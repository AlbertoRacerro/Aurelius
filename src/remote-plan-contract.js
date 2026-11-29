// Inbound plan updates are data only. V1 deliberately permits new study objectives,
// not changes to milestones, routine, existing tasks, preferences or historical records.
import {CLIENT_ID} from './private-sync-contract.js';
import {applyPlanPatch} from './plan-import.js';
const HASH=/^[a-f0-9]{64}$/,ID=/^[A-Za-z0-9_-]{1,80}$/;
const only=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
export const MAX_REMOTE_PLAN_BYTES=90000;
export function validateRemotePlan(doc,now=Date.now()){
 if(!only(doc,['schema','update_id','target_client_id','base_revision','base_data_hash','base_captured_at','generated_at','expires_at','plan'])||doc.schema!==1||typeof doc.update_id!=='string'||!ID.test(doc.update_id)||typeof doc.target_client_id!=='string'||!CLIENT_ID.test(doc.target_client_id)||!Number.isSafeInteger(doc.base_revision)||doc.base_revision<1||typeof doc.base_data_hash!=='string'||!HASH.test(doc.base_data_hash)||![doc.base_captured_at,doc.generated_at,doc.expires_at].every(Number.isSafeInteger)||doc.base_captured_at>doc.generated_at||doc.generated_at>now+300000||doc.base_captured_at<now-86400000||doc.expires_at<=now||doc.expires_at<=doc.generated_at||doc.expires_at>doc.generated_at+86400000)throw Error('Aggiornamento remoto non valido o scaduto');
 const p=doc.plan;
 if(!only(p,['format','version','id','objectives'])||p.format!=='aurelius-plan-patch'||p.version!==2||p.id!==doc.update_id||!Array.isArray(p.objectives)||!p.objectives.length||p.objectives.length>100||p.objectives.some(t=>!t||t.lockedDate!==false||t.scheduledDate!==null))throw Error('Operazioni remote non consentite');
 if(new TextEncoder().encode(JSON.stringify(doc)).length>MAX_REMOTE_PLAN_BYTES)throw Error('Aggiornamento remoto troppo grande');
 return doc;
}
export function checkRemoteBase(doc,{client_id,revision,data_hash,captured_at}){
 if(doc.target_client_id!==client_id||doc.base_revision!==revision||doc.base_data_hash!==data_hash||doc.base_captured_at!==captured_at)throw Error('Copia privata cambiata: rigenera il piano');
}
export function applyRemotePlan(state,doc,now=Date.now()){
 validateRemotePlan(doc,now);
 if(state.settings?.remotePlans!==true||state.settings.privateSync===false)throw Error('Aggiornamenti remoti non abilitati');
 if((state.importedPlans||[]).includes(doc.update_id))return {state,alreadyApplied:true};
 if(state.timer||state.taskFocus)throw Error('Termina prima il timer');
 for(const t of doc.plan.objectives){
  const c=(state.campaigns||[]).find(x=>x.id===t.campaignId);
  if(!c||!c.active||!c.autoPlan||t.act!==c.act||t.due>c.planThrough)throw Error('Obiettivo fuori dalla campagna attiva');
 }
 return applyPlanPatch(state,doc.plan,now);
}
