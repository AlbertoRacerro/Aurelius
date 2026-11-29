// Inbound plans are data only. Reuse the local V2 validator for every calendar and campaign edit.
import {CLIENT_ID} from './private-sync-contract.js';
import {applyPlanPatch} from './plan-import.js';
import {findTask,moveTask,normalizeTaskInput,taskPriority,validImportance,validWants} from './todos.js';
import {validateObjective,validateCampaignState} from './campaign.js';
import {partsAt} from './time.js';
import {makePlanUndo} from './remote-plan-undo.js';
const HASH=/^[a-f0-9]{64}$/,ID=/^[A-Za-z0-9_-]{1,80}$/;
const only=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const ident=x=>typeof x==='string'&&ID.test(x);
const arr=(x,max)=>Array.isArray(x)&&x.length<=max;
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const MAX_REMOTE_PLAN_BYTES=90000;
export function validateRemotePlan(doc,now=Date.now()){
 assert(only(doc,['schema','update_id','target_client_id','base_revision','base_data_hash','base_captured_at','generated_at','expires_at','plan','task_changes'])&&[1,2].includes(doc.schema)&&ident(doc.update_id)&&typeof doc.target_client_id==='string'&&CLIENT_ID.test(doc.target_client_id)&&Number.isSafeInteger(doc.base_revision)&&doc.base_revision>=1&&typeof doc.base_data_hash==='string'&&HASH.test(doc.base_data_hash)&&[doc.base_captured_at,doc.generated_at,doc.expires_at].every(Number.isSafeInteger)&&doc.base_captured_at<=doc.generated_at&&doc.generated_at<=now+300000&&doc.base_captured_at>=now-86400000&&doc.expires_at>now&&doc.expires_at>doc.generated_at&&doc.expires_at<=doc.generated_at+86400000,'Aggiornamento remoto non valido o scaduto');
 const p=doc.plan;
 assert(only(p,doc.schema===1?['format','version','id','objectives']:['format','version','id','objectives','campaigns','moves','days'])&&p.format==='aurelius-plan-patch'&&p.version===2&&p.id===doc.update_id,'Operazioni remote non consentite');
 for(const [key,max] of [['objectives',100],['campaigns',20],['moves',100],['days',90]])if(p[key]!==undefined)assert(arr(p[key],max),'Dimensione piano non valida');
 const tc=doc.task_changes===undefined?[]:doc.task_changes;
 assert(arr(tc,100)&&(doc.schema===2||tc.length===0),'Operazioni attività non consentite');
 if(doc.schema===1)assert(p.objectives?.length&&p.objectives.every(t=>t&&t.lockedDate===false&&t.scheduledDate===null),'Operazioni remote non consentite');
 assert(tc.length||['objectives','campaigns','moves','days'].some(k=>p[k]?.length),'Piano vuoto');
 assert(new TextEncoder().encode(JSON.stringify(doc)).length<=MAX_REMOTE_PLAN_BYTES,'Aggiornamento remoto troppo grande');
 return doc;
}
export function checkRemoteBase(doc,{client_id,revision,data_hash,captured_at}){
 if(doc.target_client_id!==client_id||doc.base_revision!==revision||doc.base_data_hash!==data_hash||doc.base_captured_at!==captured_at)throw Error('Copia privata cambiata: rigenera il piano');
}
// The writer uses this exact projection for expected values; private note text and timer history are not accepted as commands.
export function taskProjection(state,t){
 const base={text:t.text,act:t.act,priority:taskPriority(t),due:t.due||'',importance:t.importance??null,intent:(state.wants||[]).some(x=>x.id===t.id)?'want':'must'};
 if(t.campaignId)Object.assign(base,{campaignId:t.campaignId,stage:t.stage,criterion:t.criterion,estimatedMinutes:t.estimatedMinutes,estimateMin:t.estimateMin,estimateMax:t.estimateMax,scheduledDate:t.scheduledDate,lockedDate:t.lockedDate});
 return base;
}
function equalProjection(expected,actual){
 return only(expected,Object.keys(actual))&&Object.keys(expected).length===Object.keys(actual).length&&Object.keys(actual).every(k=>same(expected[k],actual[k]));
}
function strictInput(x){
 assert(typeof x.text==='string'&&typeof x.act==='string'&&typeof x.priority==='string'&&typeof x.due==='string'&&['must','want'].includes(x.intent)&&(x.importance===null||validImportance(x.importance)),'Valori attività non validi');
}
function applyTaskChanges(s,changes,plan,now){
 const seen=new Set([...(plan.objectives||[]),...(plan.moves||[])].map(t=>t.id)),today=partsAt(now,s.settings.tz).date;
 let added=0,edited=0;
 for(const op of changes){
  assert(only(op,['id','expected','changes'])&&ident(op.id)&&!seen.has(op.id)&&op.changes&&Object.keys(op.changes).length,'Operazione attività duplicata o non valida');seen.add(op.id);
  const old=findTask(s,op.id),c=op.changes;
  if(!old){
   assert(op.expected===null&&only(c,['text','act','priority','due','importance','intent']),'Nuova attività non valida o già cambiata');
   const raw={due:'',importance:null,...c};strictInput(raw);const v=normalizeTaskInput(raw,s.activities);
   assert(!v.due||v.due>=today,'Scadenza nuova attività nel passato');
   assert(v.intent!=='want'||(s.wants||[]).length<2000,'Archivio Voglio pieno');
   (v.intent==='want'?(s.wants||=[]):s.backlog).push({id:op.id,...v,done:false,at:now});added++;continue;
  }
  assert(!old.done&&s.taskFocus?.taskId!==old.id&&equalProjection(op.expected,taskProjection(s,old)),'Attività completata, in corso o cambiata');
  const actual=taskProjection(s,old);
  const allowed=old.campaignId?['text','priority','importance','due','criterion','estimatedMinutes','estimateMin','estimateMax','stage']:['text','act','priority','due','importance','intent'];
  assert(only(c,allowed),'Modifica attività non consentita');
  const raw={...actual,...c};strictInput(raw);const v=normalizeTaskInput(raw,s.activities);
  assert(!v.due||v.due===actual.due||v.due>=today,'Scadenza modificata nel passato');
  assert(!old.remindAt||v.due===actual.due,'Modifica locale necessaria: esiste un promemoria esplicito');
  if(old.campaignId){
   const objective=validateObjective({...old,...c,...v});
   const campaign=s.campaigns.find(x=>x.id===old.campaignId);
   assert(campaign&&objective.due<=campaign.planThrough,'Scadenza fuori campagna');
   Object.assign(old,objective,{priority:v.priority,importance:v.importance,intent:'must'});
  }else{
   if(v.intent!==actual.intent)moveTask(s,old.id,v.intent);
   Object.assign(findTask(s,old.id),v);
  }
  edited++;
 }
 assert(validWants(s),'Archivio Voglio non valido');validateCampaignState(s);
 return {added,edited};
}
export function applyRemotePlan(state,doc,now=Date.now()){
 validateRemotePlan(doc,now);
 assert(state.settings?.remotePlans===true&&state.settings.privateSync!==false,'Aggiornamenti remoti non abilitati');
 if((state.importedPlans||[]).includes(doc.update_id))return {state,alreadyApplied:true};
 assert(!state.timer&&!state.taskFocus,'Termina prima il timer');
 if(doc.schema===1)for(const t of doc.plan.objectives){
  const c=(state.campaigns||[]).find(x=>x.id===t.campaignId);
  assert(c&&c.active&&c.autoPlan&&t.act===c.act&&t.due<=c.planThrough,'Obiettivo fuori dalla campagna attiva');
 }
 const prepared=structuredClone(state);
 const tasks=applyTaskChanges(prepared,doc.task_changes||[],doc.plan,now);
 const result=applyPlanPatch(prepared,doc.plan,now);
 const next=result.state;
 // V2 rejects expired/past changes in the local validator; preserve an explicit undo of the planning scope only.
 if(doc.schema===2)next.remotePlanUndo=makePlanUndo(state,next,doc.update_id,now);
 return {...result,backlogAdded:result.backlogAdded+tasks.added,tasksEdited:tasks.edited};
}
