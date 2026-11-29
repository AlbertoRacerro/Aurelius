// Task management is separate from time accounting: checking an item never adds study hours.
export const PRIORITIES = Object.freeze([
  { id: 'P0', label: 'Urgente' },
  { id: 'P1', label: 'Alta priorità' },
  { id: 'P2', label: 'Importante' },
  { id: 'P3', label: 'Flessibile' },
  { id: 'D', label: 'Rimandata' },
]);
const rank = Object.fromEntries(PRIORITIES.map((p, i) => [p.id, i]));
const legacyImportance={P0:10,P1:8,P2:6,P3:4,D:1};
export const validImportance=x=>typeof x==='number'&&Number.isFinite(x)&&x>=1&&x<=10&&Number.isInteger(x*2);
export const taskImportance=t=>validImportance(t?.importance)?t.importance:legacyImportance[taskPriority(t)];
export const findTask=(state,id)=>state.backlog.find(x=>x.id===id)||(state.wants||[]).find(x=>x.id===id);

export function taskPriority(task) {
  return Object.hasOwn(rank, task?.priority) ? task.priority : 'P3';
}

export function orderedTasks(backlog, filter = 'open') {
  const tasks = (Array.isArray(backlog) ? backlog : []).filter((task) =>
    task && task.id && typeof task.text === 'string');
  const shown = tasks.filter((task) => filter === 'all' || (filter === 'done' ? task.done : !task.done));
  return shown.slice().sort((a, b) =>
    Number(!!a.done) - Number(!!b.done) ||
    Number(taskPriority(b)==='P0')-Number(taskPriority(a)==='P0') ||
    Number(taskPriority(a)==='D')-Number(taskPriority(b)==='D') ||
    taskImportance(b)-taskImportance(a) ||
    rank[taskPriority(a)] - rank[taskPriority(b)] ||
    String(a.due || '9999-12-31').localeCompare(String(b.due || '9999-12-31')) ||
    Number(a.at || 0) - Number(b.at || 0) ||
    String(a.id).localeCompare(String(b.id)));
}

export function normalizeTaskInput(input, activities) {
  const text = String(input.text || '').trim();
  if (!text || text.length > 300) throw new Error('Inserisci un testo (massimo 300 caratteri)');
  const priority = input.priority || 'P3';
  if (!Object.hasOwn(rank, priority)) throw new Error('Priorità non valida');
  const act = String(input.act || '');
  if (!activities.some((a) => a.id === act)) throw new Error('Categoria non valida');
  const due = String(input.due || '');
  if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) ||
    Number.isNaN(Date.parse(due)) || new Date(due + 'T00:00:00Z').toISOString().slice(0, 10) !== due)) throw new Error('Scadenza non valida');
  const extra={};
  if(input.importance!==undefined){const v=input.importance===''||input.importance===null?null:Number(input.importance);if(v!==null&&!validImportance(v))throw Error('Priorità numerica non valida (1–10, passi di 0,5)');extra.importance=v;}
  if(input.intent!==undefined){if(!['must','want','unclassified'].includes(input.intent))throw Error('Lista non valida');extra.intent=input.intent;}
  return { text, priority, act, due, ...extra };
}

// Move without changing ID, history, completion or a previously declared deadline.
// Optional desires are outside backlog, so old Worker contracts do not issue their task reminders.
export function moveTask(state,id,destination){
 if(!['must','want'].includes(destination))throw Error('Lista non valida');
 state.wants||=[];
 const from=destination==='want'?state.backlog:state.wants,to=destination==='want'?state.wants:state.backlog;
 const i=from.findIndex(t=>t.id===id);
 if(i<0){if(to.some(t=>t.id===id))return false;throw Error('Attività non trovata');}
 const t=from[i];
 if(t.campaignId&&destination==='want')throw Error('Obiettivo di campagna: modifica prima la campagna');
 if(state.taskFocus?.taskId===id)throw Error('Termina prima il timer');
 if(to.some(t=>t.id===id))throw Error('Identificativo duplicato');
 if(destination==='want'&&to.length>=2000)throw Error('Archivio Voglio pieno: esporta un backup');
 from.splice(i,1);to.push({...t,intent:destination});return true;
}
export function validWants(state){
 if(state.wants===undefined)return true;
 if(!Array.isArray(state.wants)||state.wants.length>2000||!Array.isArray(state.backlog||[]))return false;
 const seen=new Set((state.backlog||[]).map(t=>t?.id));
 return state.wants.every(t=>{if(!t||typeof t.id!=='string'||!t.id||seen.has(t.id)||typeof t.text!=='string'||!t.text.trim()||t.text.length>300||typeof t.act!=='string'||typeof t.done!=='boolean'||t.campaignId||t.intent!=='want'||(t.importance!==undefined&&t.importance!==null&&!validImportance(t.importance)))return false;seen.add(t.id);return true;});
}
