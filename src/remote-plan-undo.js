// One reversible remote planning change, never a restore of the whole backup.
import {dayPlan,occurrences,occurrencesBetween,validateBlocks} from './schedule.js';
import {partsAt,addDays} from './time.js';
import {validateCampaignState} from './campaign.js';
import {validWants} from './todos.js';
const KEYS=['backlog','wants','campaigns','dateOverrides'];
const MAX_BYTES=180000,MAX_AGE=24*3600000;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
const scope=(state,k)=>state[k]??(k==='dateOverrides'?{}:[]);
export function validPlanUndo(r){
 if(r===null||r===undefined)return true;
 if(!object(r)||Object.keys(r).some(k=>!['id','appliedAt','before','after','calendarGuard'].includes(k))||typeof r.id!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(r.id)||!Number.isSafeInteger(r.appliedAt)||r.appliedAt<1||!object(r.before)||!object(r.after))return false;
 const keys=Object.keys(r.before);
 if(!keys.length||keys.length!==Object.keys(r.after).length||keys.some(k=>!KEYS.includes(k)||!Object.hasOwn(r.after,k)||(k==='dateOverrides'?(!object(r.before[k])||!object(r.after[k])):(!Array.isArray(r.before[k])||!Array.isArray(r.after[k])))))return false;
 if(keys.includes('dateOverrides')&&(!object(r.calendarGuard)||!object(r.calendarGuard.template)||!object(r.calendarGuard.weekOverrides)))return false;
 return new TextEncoder().encode(JSON.stringify(r)).length<=MAX_BYTES;
}
export function makePlanUndo(before,after,id,now){
 const r={id,appliedAt:now,before:{},after:{}};
 for(const k of KEYS)if(!same(scope(before,k),scope(after,k))){r.before[k]=structuredClone(scope(before,k));r.after[k]=structuredClone(scope(after,k));}
 if(!Object.keys(r.before).length)return null;
 if(r.before.dateOverrides)r.calendarGuard={template:structuredClone(before.template),weekOverrides:structuredClone(before.weekOverrides),templateHistory:structuredClone(before.templateHistory||[])};
 assert(validPlanUndo(r),'Modifica troppo grande per un annullamento sicuro; suddividi il piano');
 return r;
}
export function undoRemotePlan(state,now=Date.now()){
 const r=state.remotePlanUndo;
 assert(r&&validPlanUndo(r)&&Number.isSafeInteger(now)&&now>=r.appliedAt&&now-r.appliedAt<=MAX_AGE,'Nessuna modifica remota annullabile');
 assert(!state.timer&&!state.taskFocus,'Termina prima il timer');
 const next=structuredClone(state);
 for(const k of Object.keys(r.before)){
  assert(same(scope(state,k),r.after[k]),'Il piano è stato modificato nel frattempo; annullamento non sicuro');
  next[k]=structuredClone(r.before[k]);
 }
 // Do not remove any task with recorded attempts after the update, nor invalidate history.
 const beforeTasks=[...scope(next,'backlog'),...scope(next,'wants')],afterTasks=[...scope(state,'backlog'),...scope(state,'wants')];
 const changed=new Set(afterTasks.filter(t=>!same(t,beforeTasks.find(x=>x.id===t.id))).map(t=>t.id));
 assert(!(state.taskRuns||[]).some(run=>changed.has(run.taskId)&&(!beforeTasks.some(t=>t.id===run.taskId)||run.endedAt>=r.appliedAt)),'Esiste attività misurata: conserva lo storico');
 if(r.before.dateOverrides){
  assert(same(state.template,r.calendarGuard.template)&&same(state.weekOverrides,r.calendarGuard.weekOverrides)&&same(state.templateHistory||[],r.calendarGuard.templateHistory||[]),'Il modello settimanale è cambiato; annullamento non sicuro');
  const dates=new Set([...Object.keys(r.before.dateOverrides),...Object.keys(r.after.dateOverrides)]);
  for(const d of dates){
   if(same(r.before.dateOverrides[d],r.after.dateOverrides[d]))continue;
   assert(/^\d{4}-\d{2}-\d{2}$/.test(d)&&d>=partsAt(now,state.settings.tz).date,'Giornata già trascorsa');
   assert(!validateBlocks(dayPlan(next,d).blocks).errors.length,'Calendario non valido');
   const a=occurrences(state,d),b=occurrences(next,d);
   const diff=[...a.filter(o=>!b.some(x=>same(x.block,o.block))),...b.filter(o=>!a.some(x=>same(x.block,o.block)))];
   for(const o of diff)assert(o.startMs>now&&!state.accounts?.[o.id]&&!state.entries.some(e=>e.occ===o.id),'Un blocco modificato è già iniziato o registrato');
   const near=occurrencesBetween(next,addDays(d,-1),addDays(d,1));
   for(const x of near.filter(o=>o.date===d))for(const y of near)if(x!==y)assert(x.endMs<=y.startMs||y.endMs<=x.startMs,'Conflitto fra giornate dopo annullamento');
  }
 }
 validateCampaignState(next);assert(validWants(next),'Archivio Voglio non valido');
 // Never remove importedPlans: replay remains prohibited after an undo.
 next.remotePlanUndo=null;
 return next;
}
