// Inbound plans are data only. Reuse the local V2 validator for every calendar and campaign edit.
import {CLIENT_ID} from './private-sync-contract.js';
import {applyPlanPatch} from './plan-import.js';
import {findTask,moveTask,normalizeTaskInput,taskPriority,validImportance,validWants} from './todos.js';
import {validateObjective,validateCampaignState,replanCampaigns} from './campaign.js';
import {partsAt,parseHM,instantOf} from './time.js';
import {dayPlan,occurrences,findOccurrence,changeWeeklyTemplate} from './schedule.js';
import {accountingProjection,recordDeclared,reopen,reopenDeclaredEntry} from './ledger.js';
import {makePlanUndo} from './remote-plan-undo.js';
const HASH=/^[a-f0-9]{64}$/,ID=/^[A-Za-z0-9_-]{1,80}$/;
const only=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const ident=x=>typeof x==='string'&&ID.test(x);
const arr=(x,max)=>Array.isArray(x)&&x.length<=max;
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const MAX_REMOTE_PLAN_BYTES=90000;
export function validateRemotePlan(doc,now=Date.now()){
 const durable=doc?.schema>=3;
 assert(only(doc,['schema','update_id','target_client_id','base_revision','base_data_hash','base_captured_at','generated_at','expires_at','plan','task_changes','operations'])&&[1,2,3,4,5].includes(doc.schema)&&ident(doc.update_id)&&typeof doc.target_client_id==='string'&&CLIENT_ID.test(doc.target_client_id)&&Number.isSafeInteger(doc.base_revision)&&doc.base_revision>=1&&typeof doc.base_data_hash==='string'&&HASH.test(doc.base_data_hash)&&[doc.base_captured_at,doc.generated_at].every(x=>Number.isSafeInteger(x)&&x>0)&&doc.base_captured_at<=doc.generated_at&&doc.generated_at<=now+300000&&(durable?doc.expires_at===null:Number.isSafeInteger(doc.expires_at)&&doc.base_captured_at>=now-86400000&&doc.expires_at>now&&doc.expires_at>doc.generated_at&&doc.expires_at<=doc.generated_at+86400000),'Aggiornamento remoto non valido o scaduto');
 const p=doc.plan;
 assert(only(p,doc.schema===1?['format','version','id','objectives']:['format','version','id','objectives','campaigns','moves','days'])&&p.format==='aurelius-plan-patch'&&p.version===2&&p.id===doc.update_id,'Operazioni remote non consentite');
 for(const [key,max] of [['objectives',100],['campaigns',20],['moves',100],['days',90]])if(p[key]!==undefined)assert(arr(p[key],max),'Dimensione piano non valida');
 const tc=doc.task_changes===undefined?[]:doc.task_changes;
 assert(arr(tc,100)&&(doc.schema>=2||tc.length===0),'Operazioni attività non consentite');
 if(doc.schema===1)assert(p.objectives?.length&&p.objectives.every(t=>t&&t.lockedDate===false&&t.scheduledDate===null),'Operazioni remote non consentite');
 const ops=doc.operations===undefined?[]:doc.operations;
 assert(arr(ops,50)&&(doc.schema>=4||ops.length===0)&&(!ops.length||doc.update_id.length<=60),'Operazioni adapter non valide');
 assert(ops.filter(o=>o?.kind==='planning.template').length<2&&(doc.schema===5||!ops.some(o=>o?.kind==='planning.template')),'Modifica permanente non consentita');
 assert(tc.length||ops.length||['objectives','campaigns','moves','days'].some(k=>p[k]?.length),'Piano vuoto');
 assert(new TextEncoder().encode(JSON.stringify(doc)).length<=MAX_REMOTE_PLAN_BYTES,'Aggiornamento remoto troppo grande');
 return doc;
}
export function checkRemoteBase(doc,{client_id,revision,data_hash,captured_at}){
 const exact=doc.base_revision===revision&&doc.base_data_hash===data_hash&&doc.base_captured_at===captured_at;
 const advanced=doc.schema>=3&&Number.isSafeInteger(revision)&&Number.isSafeInteger(captured_at)&&revision>doc.base_revision&&captured_at>=doc.base_captured_at;
 if(doc.target_client_id!==client_id||(!exact&&!advanced))throw Error('Copia privata cambiata: rigenera il piano');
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
function applyTaskChanges(s,changes,plan,now,schema){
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
  if(schema>=3&&Object.hasOwn(c,'done')){
   assert(only(c,['done','completedAt'])&&c.done===true&&Number.isSafeInteger(c.completedAt)&&c.completedAt>0&&c.completedAt<=now&&c.completedAt>=(old.at||0),'Completamento non valido');
   old.done=true;old.completedAt=c.completedAt;edited++;continue;
  }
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

// V3 does not resurrect elapsed calendar groups. Each day is atomic; preserve current-day
// changes only if the existing validator can still apply them without rewriting past time.
// Independent future days and tasks may still be applied; real conflicts reject the batch.
const exactDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
function durablePlan(state,source,now){
 const plan=structuredClone(source),today=partsAt(now,state.settings.tz).date,skippedDates=[],seen=new Set(),known=new Set(state.activities.map(a=>a.id));
 if(plan.days!==undefined)plan.days=plan.days.filter(change=>{
  assert(only(change,['date','expectedBlocks','blocks'])&&exactDate(change.date)&&!seen.has(change.date)&&arr(change.expectedBlocks,100)&&arr(change.blocks,100),'Modifica giornaliera V3 non valida');seen.add(change.date);
  const ids=new Set();
  for(const block of change.blocks){
   assert(only(block,['id','start','end','act','note','provisional','source','context','fixed'])&&ident(block.id)&&!ids.has(block.id)&&parseHM(block.start)!=null&&parseHM(block.end)!=null&&known.has(block.act)&&(block.note===undefined||typeof block.note==='string'&&block.note.length<=300)&&(block.provisional===undefined||typeof block.provisional==='boolean')&&(block.fixed===undefined||typeof block.fixed==='boolean')&&(block.source===undefined||typeof block.source==='string'&&block.source.length<=80)&&(block.context===undefined||block.context===''||block.context==='shopping'),'Blocco V3 non valido');ids.add(block.id);
  }
  if(change.date<today){skippedDates.push(change.date);return false;}
  const old=dayPlan(state,change.date).blocks;
  assert(same(old,change.expectedBlocks),'Conflitto: giornata cambiata; ricarica il piano');
  if(change.date!==today)return true;
  const missing=occurrences(state,change.date).filter(o=>!change.blocks.some(b=>same(b,o.block)));
  assert(!missing.some(o=>o.block.fixed||state.accounts?.[o.id]||state.entries.some(e=>e.occ===o.id)),'Un blocco fisso o registrato non può essere riscritto');
  if(missing.some(o=>o.startMs<=now)||change.blocks.some(b=>!old.some(x=>same(x,b))&&instantOf(change.date,parseHM(b.start),state.settings.tz)<=now)){skippedDates.push(change.date);return false;}
  return true;
 });
 // An unchanged assignment date alone is not enough: a concurrent task edit or lock must win.
 if(plan.moves!==undefined)plan.moves=plan.moves.map(m=>{
  assert(only(m,['id','expected','expectedScheduledDate','scheduledDate','lockedDate']),'Rinvio V3 non valido');
  const t=findTask(state,m.id);assert(t&&!t.done&&equalProjection(m.expected,taskProjection(state,t)),'Obiettivo cambiato: rigenera il piano');
  const {expected,...rest}=m;return rest;
 });
 return {plan,skippedDates};
}

const HM=/^([01][0-9]|2[0-3]):[0-5][0-9]$/;
function validHabit(k,v){
 if(!v||typeof v.enabled!=='boolean')return false;
 if(k==='water')return only(v,['enabled','from','to','everyMinutes'])&&typeof v.from==='string'&&typeof v.to==='string'&&HM.test(v.from)&&HM.test(v.to)&&v.from<=v.to&&v.everyMinutes===120;
 if(k==='ideas')return only(v,['enabled']);
 return ['bottle','shutdown','bedtime','quote','care','personalPause'].includes(k)&&only(v,['enabled','time'])&&typeof v.time==='string'&&HM.test(v.time);
}
function applyOperations(s,ops,now,id){
 let seq=0;const makeId=()=> 'agent-'+id+'-'+(++seq);
 for(const op of ops){
  assert(op&&typeof op.kind==='string','Operazione non valida');
  if(op.kind==='accounting.record'||op.kind==='accounting.reopen'){
   const rec=op.kind==='accounting.record';
   assert(only(op,rec?['kind','occ_id','expected','segments','allocations','close']:['kind','occ_id','expected']),'Consuntivo non valido');
   if(rec&&op.occ_id===null){assert(op.expected===null,'Precondizione non valida');recordDeclared(s,null,op,now,makeId);continue;}
   assert(typeof op.occ_id==='string'&&op.occ_id.length<=160&&exactDate(op.occ_id.split('~')[0]),'Blocco non valido');
   const occ=findOccurrence(s,op.occ_id);
   assert(occ&&occ.endMs<=now&&same(op.expected,accountingProjection(s,occ)),'Blocco non concluso o consuntivo cambiato');
   if(rec)recordDeclared(s,occ,op,now,makeId);
   else{
    const linked=s.entries.filter(x=>x.occ===occ.id||(x.src==='chat'&&x.remoteOcc===occ.id));
    assert((s.accounts[occ.id]||linked.length)&&linked.every(e=>['confirm','split','manual','chat'].includes(e.src)&&!e.session&&!e.unconfirmed),'Registrazione protetta o già aperta');
    s.accountingCorrections=[...(s.accountingCorrections||[]),{occ:occ.id,entryIds:linked.map(e=>e.id),at:now}].slice(-200);
    reopen(s,occ.id);
   }
  }else if(op.kind==='accounting.reopen_entry'){
   assert(only(op,['kind','expected']),'Correzione non valida');reopenDeclaredEntry(s,op.expected);
   s.accountingCorrections=[...(s.accountingCorrections||[]),{occ:null,entryIds:[op.expected.id],at:now}].slice(-200);
  }else if(op.kind==='preferences.habit'){
   assert(only(op,['kind','habit','expected','value'])&&validHabit(op.habit,op.value)&&same(s.settings.habits[op.habit],op.expected)&&!same(op.expected,op.value),'Rituale non valido o cambiato');
   s.settings.habits[op.habit]=structuredClone(op.value);
  }else throw Error('Operazione adapter non supportata');
 }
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
 const {plan,skippedDates}=doc.schema>=3?durablePlan(state,doc.plan,now):{plan:doc.plan,skippedDates:[]};
 const prepared=structuredClone(state),ops=doc.operations||[];
 const templateOp=ops.find(o=>o?.kind==='planning.template');
 applyOperations(prepared,ops.filter(o=>o!==templateOp),now,doc.update_id);
 const tasks=applyTaskChanges(prepared,doc.task_changes||[],plan,now,doc.schema);
 const useful=(doc.task_changes||[]).length||['objectives','campaigns','moves','days'].some(k=>plan[k]?.length);
 const result=doc.schema>=3&&!useful?{state:prepared,alreadyApplied:false,backlogAdded:0,daysEdited:0,campaignsAdded:0}:applyPlanPatch(prepared,plan,now);
 const next=result.state;
 let templateFrom=null;
 if(templateOp){
  assert(only(templateOp,['kind','changes']),'Operazione modello non valida');
  templateFrom=changeWeeklyTemplate(next,templateOp.changes,now);
  assert(templateFrom,'Modello già invariato');replanCampaigns(next,now);validateCampaignState(next);
 }
 if(doc.schema>=3&&!useful)next.importedPlans=[...(state.importedPlans||[]),doc.update_id];
 let changed=true;
 if(doc.schema>=2){
  const undo=ops.length?null:makePlanUndo(state,next,doc.update_id,now);changed=ops.length>0||!!undo;
  if(doc.schema===2||undo||ops.length)next.remotePlanUndo=undo;
 }
 if(doc.schema>=3)next.remotePlanReceipt={update_id:doc.update_id,received_at:now,changed,skipped_dates:skippedDates,...(doc.schema>=4?{operations_applied:ops.length}:{}),...(templateFrom?{template_effective_from:templateFrom}:{})};
 return {...result,backlogAdded:result.backlogAdded+tasks.added,tasksEdited:tasks.edited,changed,skippedDates,operationsApplied:ops.length};
}
