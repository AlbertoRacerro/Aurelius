import {makeSnapshot,syncMeta,PRIVATE_META} from './private-sync.js';
import {PERSONAL_AUTH,personalRequest} from './inbox.js';
import {KEY} from './store.js';
import {validateRemotePlan,checkRemoteBase,applyRemotePlan} from './remote-plan-contract.js';

/** No mutation: caller saves the prepared state synchronously after a final current-state check. */
export async function receiveRemotePlan(state,storage,api,{now=Date.now(),fetchImpl=fetch,clock=Date.now}={}){
 if(state.settings?.remotePlans!==true||state.settings.privateSync===false||state.taskFocus||state.timer)return {status:'disabled'};
 const token=storage.getItem(PERSONAL_AUTH),device=state.settings.push?.token;
 if(!token||!device)return {status:'not-connected'};
 const meta=syncMeta(storage);
 if(!meta.revision||!meta.data_hash||!meta.synced_at)return {status:'no-copy'};
 const original=storage.getItem(KEY),metaRaw=storage.getItem(PRIVATE_META),stateRaw=JSON.stringify(state);
 const unchanged=()=>storage.getItem(KEY)===original&&storage.getItem(PRIVATE_META)===metaRaw&&storage.getItem(PERSONAL_AUTH)===token&&JSON.stringify(state)===stateRaw;
 const res=await personalRequest(api,token,'/v1/personal/plan',{client_id:meta.client_id,device_token:device},fetchImpl);
 if(!unchanged())return {status:'stale'};
 if(res?.status==='none'||res?.status==='stale')return {status:res.status};
 if(res?.status!=='ready')throw Error('Risposta piano remoto non valida');
 const doc=validateRemotePlan(res.update,now);
 if((state.importedPlans||[]).includes(doc.update_id))return {status:'none'};
 checkRemoteBase(doc,{client_id:meta.client_id,revision:meta.revision,data_hash:meta.data_hash,captured_at:meta.synced_at});
 // Legacy contracts bind the entire snapshot. V3 checks exact element preconditions
 // against current local state instead; the final unchanged() CAS still protects concurrent writes.
 if(doc.schema<3){
  const local=await makeSnapshot(state,storage,doc.base_captured_at);
  if(!unchanged()||local.data_hash!==doc.base_data_hash)return {status:'stale'};
 }
 const result=applyRemotePlan(state,doc,clock());
 return {status:'ready',state:result.state,count:result.backlogAdded,edited:result.tasksEdited||0,days:result.daysEdited||0,changed:result.changed??true,skippedDates:result.skippedDates||[],operationsApplied:result.operationsApplied||0,unchanged};
}
