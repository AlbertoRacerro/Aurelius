// Private campaign metadata, independent of study materials and actual time records.
import {addDays,partsAt} from './time.js';
import {occurrencesBetween} from './schedule.js';
import {union,gaps} from './ledger.js';
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const txt=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
const ident=x=>typeof x==='string'&&ID.test(x);
const obj=x=>x&&typeof x==='object'&&!Array.isArray(x);
const integer=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
const kinds=['first-pass','simulation','exam','other'];
const stages=['coverage','recall','application','exam-ready'];
export function validateCampaign(c){
 if(!obj(c)||!ident(c.id)||!ident(c.act)||!txt(c.title,120)||typeof c.why!=='string'||c.why.length>800||!date(c.planThrough)||typeof c.active!=='boolean'||typeof c.autoPlan!=='boolean'||!integer(c.revision,1,1e9)||!Array.isArray(c.milestones)||c.milestones.length>20)throw Error('Campagna non valida');
 const seen=new Set();
 for(const m of c.milestones){if(!obj(m)||!ident(m.id)||seen.has(m.id)||!kinds.includes(m.kind)||!date(m.date)||!txt(m.label,120))throw Error('Milestone non valida');seen.add(m.id);}
 return {id:c.id,act:c.act,title:c.title.trim(),why:c.why.trim(),planThrough:c.planThrough,active:c.active,autoPlan:c.autoPlan,revision:c.revision,milestones:c.milestones.map(m=>({id:m.id,kind:m.kind,date:m.date,label:m.label.trim()}))};
}
export function validateObjective(t){
 if(!obj(t)||!ident(t.id)||!ident(t.act)||!txt(t.text,300)||!ident(t.campaignId)||!stages.includes(t.stage)||!txt(t.criterion,400)||!integer(t.estimatedMinutes,1,720)||!integer(t.estimateMin,1,t.estimatedMinutes)||!integer(t.estimateMax,t.estimatedMinutes,1440)||!(t.scheduledDate===null||date(t.scheduledDate))||!date(t.due)||!Array.isArray(t.prerequisites)||t.prerequisites.length>30||new Set(t.prerequisites).size!==t.prerequisites.length||t.prerequisites.some(x=>!ident(x)||x===t.id)||typeof t.lockedDate!=='boolean'||(t.lockedDate&&!t.scheduledDate)||(t.scheduledDate&&t.scheduledDate>t.due))throw Error('Obiettivo non valido');
 return {id:t.id,act:t.act,text:t.text.trim(),campaignId:t.campaignId,stage:t.stage,criterion:t.criterion.trim(),estimatedMinutes:t.estimatedMinutes,estimateMin:t.estimateMin,estimateMax:t.estimateMax,scheduledDate:t.scheduledDate,due:t.due,prerequisites:t.prerequisites.slice(),lockedDate:t.lockedDate};
}
function topo(tasks){
 const by=new Map(tasks.map(t=>[t.id,t])),marks=new Map(),out=[];
 function visit(t){if(marks.get(t.id)===1)throw Error('Dipendenza ciclica');if(marks.get(t.id)===2)return;marks.set(t.id,1);
  for(const id of t.prerequisites){const p=by.get(id);if(!p)throw Error('Prerequisito sconosciuto');visit(p);}
  marks.set(t.id,2);out.push(t);
 }
 for(const t of tasks)visit(t);return out;
}
export function validateCampaignState(state){
 const cs=state.campaigns===undefined?[]:state.campaigns, tasks=(state.backlog||[]).filter(t=>t?.campaignId!==undefined);
 if(!Array.isArray(cs)||cs.length>100||tasks.length>2000)throw Error('Archivio campagne non valido');
 const by=new Map(),acts=new Set((state.activities||[]).map(a=>a.id)),ids=new Set();
 for(const c of cs){const v=validateCampaign(c);if(by.has(v.id)||!acts.has(v.act))throw Error('Campagna o materia non valida');by.set(v.id,v);}
 for(const t of tasks){const v=validateObjective(t),c=by.get(v.campaignId);if(ids.has(v.id)||!c||c.act!==v.act||typeof t.done!=='boolean')throw Error('Riferimento obiettivo non valido');ids.add(v.id);}
 // No cross-campaign implicit dependencies.
 for(const c of cs)topo(tasks.filter(t=>t.campaignId===c.id));
 return true;
}
export function validCampaignState(state){try{return validateCampaignState(state)}catch{return false;}}
export function campaignProgress(state,id){
 const tasks=(state.backlog||[]).filter(t=>t.campaignId===id);
 return {total:tasks.length,done:tasks.filter(t=>t.done).length,coverage:tasks.filter(t=>t.stage==='coverage').length,covered:tasks.filter(t=>t.stage==='coverage'&&t.done).length,unplanned:tasks.filter(t=>!t.done&&!t.scheduledDate).length};
}
// Compute *occupied* capacity in confirmed study blocks of this subject only. Other subjects and
// generic study are intentionally not treated as this campaign's capacity. Never borrow meals or buffers.
export function campaignCapacity(state,c,now){
 const today=partsAt(now,state.settings.tz).date;
 if(c.planThrough<today)return {};
 if(c.planThrough>addDays(today,90))throw Error('Orizzonte di pianificazione superiore a 90 giorni');
 const days={};for(let d=today;d<=c.planThrough;d=addDays(d,1))days[d]=0;
 const occs=occurrencesBetween(state,addDays(today,-1),c.planThrough);
 const blocked=occs.filter(o=>o.act!==c.act||o.block.fixed).map(o=>({s:o.startMs,e:o.endMs}));
 for(const d of Object.keys(days)){
  const study=union(occs.filter(o=>o.date===d&&o.act===c.act&&!o.block.provisional&&!o.block.fixed&&o.endMs>now&&o.endMin<=1440).map(o=>({s:Math.max(now,o.startMs),e:o.endMs})));
  days[d]=Math.floor(study.flatMap(w=>gaps(blocked,w.s,w.e)).reduce((sum,w)=>sum+w.e-w.s,0)/60000);
 }
 // Reserve non-campaign estimates in the same subject and other campaigns. No double assignment.
 for(const t of state.backlog||[]){if(t.done||t.campaignId===c.id||t.act!==c.act||!Object.hasOwn(days,t.scheduledDate))continue;
  days[t.scheduledDate]=Math.max(0,days[t.scheduledDate]-(Number.isInteger(t.estimatedMinutes)?t.estimatedMinutes:0));}
 return days;
}
export function planCampaign(state,id,now,capacity=null){
 const c=(state.campaigns||[]).find(x=>x.id===id);if(!c)throw Error('Campagna non trovata');
 validateCampaignState(state);
 const today=partsAt(now,state.settings.tz).date;
 const free={...(capacity||campaignCapacity(state,c,now))};
 for(const [d,m] of Object.entries(free))if(!date(d)||d<today||d>c.planThrough||!integer(m,0,1440))throw Error('Capacità non valida');
 const tasks=state.backlog.filter(t=>t.campaignId===id),ordered=topo(tasks.slice().sort((a,b)=>a.due.localeCompare(b.due))),by=new Map(tasks.map(t=>[t.id,t]));
 const assignments=Object.create(null),unplanned=[];
 // Preserve fixed assignments and the running objective, even if they no longer fit.
 for(const t of tasks.filter(t=>!t.done&&(t.lockedDate||state.taskFocus?.taskId===t.id))){
  assignments[t.id]=t.scheduledDate||null;
  if(Object.hasOwn(free,t.scheduledDate)){if(free[t.scheduledDate]<t.estimatedMinutes)unplanned.push({id:t.id,reason:'Impegno fisso oltre capacità',minutes:t.estimatedMinutes-free[t.scheduledDate]});free[t.scheduledDate]=Math.max(0,free[t.scheduledDate]-t.estimatedMinutes);}
  else unplanned.push({id:t.id,reason:'Impegno fisso fuori capacità',minutes:t.estimatedMinutes});
 }
 for(const t of ordered){
  if(t.done||Object.hasOwn(assignments,t.id))continue;
  const deps=t.prerequisites.filter(p=>!by.get(p).done);
  if(deps.some(p=>!assignments[p])){assignments[t.id]=null;unplanned.push({id:t.id,reason:'Prerequisito non pianificabile',minutes:t.estimatedMinutes});continue;}
  const earliest=deps.map(p=>assignments[p]).sort().at(-1)||today;
  const d=Object.keys(free).sort().find(d=>d>=earliest&&d<=t.due&&free[d]>=t.estimatedMinutes);
  assignments[t.id]=d||null;
  if(d)free[d]-=t.estimatedMinutes;else unplanned.push({id:t.id,reason:'Capacità insufficiente',minutes:t.estimatedMinutes});
 }
 for(const t of tasks.filter(x=>!x.done&&x.lockedDate)){if(t.prerequisites.some(p=>!by.get(p).done&&(!assignments[p]||assignments[p]>t.scheduledDate)))unplanned.push({id:t.id,reason:'Prerequisito incompatibile con data fissa',minutes:t.estimatedMinutes});}
 return {id,assignments,unplanned,remaining:free,order:ordered.map(t=>t.id)};
}
export function replanCampaigns(state,now){
 let changed=false;
 if(state.taskFocus||state.timer)return false;
 // Sequential allocation reserves other campaigns' already assigned tasks.
 for(const c of (state.campaigns||[]).filter(c=>c.active&&c.autoPlan)){
  const result=planCampaign(state,c.id,now);
  for(const t of state.backlog){if(t.campaignId!==c.id||t.done||t.lockedDate||state.taskFocus?.taskId===t.id||!Object.hasOwn(result.assignments,t.id))continue;
   if(t.scheduledDate!==result.assignments[t.id]){t.scheduledDate=result.assignments[t.id];changed=true;}
   const order=result.order.indexOf(t.id);if(t.planOrder!==order){t.planOrder=order;changed=true;}}
 }
 return changed;
}
