import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState} from '../../src/model.js';
import {KEY} from '../../src/store.js';
import {PERSONAL_AUTH} from '../../src/inbox.js';
import {makeSnapshot,syncMeta,PRIVATE_META} from '../../src/private-sync.js';
import {validateRemotePlan,checkRemoteBase,applyRemotePlan} from '../../src/remote-plan-contract.js';
import {receiveRemotePlan} from '../../src/remote-plan.js';
const at=Date.parse('2026-10-19T10:00:00+02:00'),d='2026-10-20';
async function fixture(){
 const state=emptyState();state.settings.remotePlans=true;state.settings.push={token:'synthetic-device-token-123456789'};
 state.campaigns=[{id:'course',act:'atp',title:'Fixture',why:'Example',planThrough:d,active:true,autoPlan:true,revision:1,milestones:[]}];
 state.entries=[{id:'history',act:'atp',start:at-3600000,end:at-1800000,at:1}];
 const data=new Map(),storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)};
 storage.setItem(KEY,JSON.stringify(state));storage.setItem(PERSONAL_AUTH,'a'.repeat(32));
 const base=await makeSnapshot(state,storage,at);
 const meta={client_id:base.snapshot.client_id,revision:base.snapshot.revision,data_hash:base.data_hash,synced_at:at,context_hash:base.context_hash};
 storage.setItem(PRIVATE_META,JSON.stringify(meta));
 const doc={schema:1,update_id:'update1',target_client_id:meta.client_id,base_revision:meta.revision,base_data_hash:meta.data_hash,base_captured_at:at,generated_at:at+1000,expires_at:at+3600000,plan:{format:'aurelius-plan-patch',version:2,id:'update1',objectives:[{id:'new',act:'atp',text:'Theory fixture',campaignId:'course',stage:'coverage',criterion:'Explain the verified concept',estimatedMinutes:60,estimateMin:45,estimateMax:90,scheduledDate:null,due:d,prerequisites:[],lockedDate:false}]}};
 return {state,storage,doc,meta};
}
test('inbound update adds only new objectives, does not alter source, history, calendar or campaign dates',async()=>{
 const {state,doc}=await fixture(),before=JSON.stringify(state);
 const r=applyRemotePlan(state,doc,at+2000);assert.equal(r.backlogAdded,1);assert.equal(JSON.stringify(state),before);
 for(const key of ['entries','accounts','template','dateOverrides','weekOverrides','campaigns','settings'])assert.deepEqual(r.state[key],state[key]);
 assert.equal(applyRemotePlan(r.state,doc,at+2000).alreadyApplied,true);
 for(const edit of [x=>x.plan.days=[],x=>x.plan.campaigns=[],x=>x.plan.objectives[0].done=true,x=>x.plan.objectives[0].lockedDate=true,x=>x.plan.objectives[0].due='2026-10-21',x=>x.expires_at=at+1]){
  const p=structuredClone(doc);edit(p);assert.throws(()=>applyRemotePlan(state,p,at+2000));
 }
 state.settings.remotePlans=false;assert.throws(()=>applyRemotePlan(state,doc,at+2000));
});
test('client verifies full local base and refuses concurrent changes while waiting or after validation',async()=>{
 const {state,storage,doc}=await fixture();
 const now=at+2000,clock=()=>now,fetchImpl=async()=>Response.json({status:'ready',update:doc});
 const r=await receiveRemotePlan(state,storage,'https://worker.test',{now,clock,fetchImpl});assert.equal(r.status,'ready');assert.equal(r.count,1);assert.equal(r.unchanged(),true);assert.equal(state.backlog.length,0);
 storage.setItem(KEY,JSON.stringify({...state,backlog:[{id:'local'}]}));assert.equal(r.unchanged(),false);
 storage.setItem(KEY,JSON.stringify(state));
 const stale=await receiveRemotePlan(state,storage,'https://worker.test',{now,clock,fetchImpl:async()=>{storage.setItem(KEY,'changed');return Response.json({status:'ready',update:doc});}});assert.equal(stale.status,'stale');
 storage.setItem(KEY,JSON.stringify(state));state.wants.push({id:'local',text:'Local',act:'vita',done:false,intent:'want'});
 const changed=await receiveRemotePlan(state,storage,'https://worker.test',{now,clock,fetchImpl});assert.equal(changed.status,'stale');
});
test('wrong destination, revision, digest or capture time is rejected',async()=>{
 const {doc,meta}=await fixture(),base={client_id:meta.client_id,revision:meta.revision,data_hash:meta.data_hash,captured_at:meta.synced_at};
 checkRemoteBase(doc,base);
 for(const x of [{client_id:crypto.randomUUID()},{revision:base.revision+1},{data_hash:'a'.repeat(64)},{captured_at:at+1}])assert.throws(()=>checkRemoteBase(doc,{...base,...x}));
});
