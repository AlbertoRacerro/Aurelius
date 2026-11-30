import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState} from '../../src/model.js';
import {KEY,sane} from '../../src/store.js';
import {PERSONAL_AUTH} from '../../src/inbox.js';
import {makeSnapshot,syncMeta,PRIVATE_META} from '../../src/private-sync.js';
import {validateRemotePlan,checkRemoteBase,applyRemotePlan,taskProjection} from '../../src/remote-plan-contract.js';
import {receiveRemotePlan} from '../../src/remote-plan.js';
import {undoRemotePlan} from '../../src/remote-plan-undo.js';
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

test('schema 2 updates explicit future calendar and open tasks together, with guarded undo and replay receipt',async()=>{
 const {state,doc}=await fixture(),now=at+2000;
 state.template=Object.fromEntries(Array.from({length:7},(_,i)=>[i,[]]));
 state.backlog=[{id:'existing',text:'Old fixture',act:'vita',priority:'P2',due:'',done:false,at:1},{id:'completed',text:'Done fixture',act:'atp',priority:'P1',done:true,completedAt:1,at:1}];
 doc.schema=2;
 doc.plan.days=[{date:d,expectedBlocks:[],blocks:[{id:'routine',start:'07:20',end:'08:00',act:'routine'},{id:'study',start:'08:00',end:'12:00',act:'atp'}]}];
 doc.task_changes=[{id:'existing',expected:taskProjection(state,state.backlog[0]),changes:{text:'New fixture',priority:'P1',importance:9.5}},{id:'new-optional',expected:null,changes:{text:'Optional fixture',act:'vita',priority:'P3',intent:'want'}}];
 const before=JSON.stringify(state),r=applyRemotePlan(state,doc,now);
 assert.equal(JSON.stringify(state),before);assert.equal(r.backlogAdded,2);assert.equal(r.tasksEdited,1);assert.equal(r.daysEdited,1);assert.equal(r.state.dateOverrides[d][0].start,'07:20');
 assert.equal(r.state.backlog.find(t=>t.id==='existing').importance,9.5);assert.equal(r.state.wants[0].id,'new-optional');assert.equal(r.state.backlog.find(t=>t.id==='new').scheduledDate,d);assert.equal(sane(r.state),true);
 assert.deepEqual(r.state.entries,state.entries);assert.deepEqual(r.state.backlog.find(t=>t.id==='completed'),state.backlog[1]);
 const undone=undoRemotePlan(r.state,now+1000);for(const k of ['backlog','wants','campaigns','dateOverrides','entries','accounts'])assert.deepEqual(undone[k],state[k]);
 assert.equal(undone.remotePlanUndo,null);assert.equal(applyRemotePlan(undone,doc,now+1000).alreadyApplied,true);
 const edited=structuredClone(r.state);edited.backlog[0].text='Local changed';assert.throws(()=>undoRemotePlan(edited,now+1000),/modificato/);
 const attempted=structuredClone(r.state);attempted.taskRuns=[{taskId:'new',endedAt:now+1}];assert.throws(()=>undoRemotePlan(attempted,now+1000),/misurata/);
 assert.throws(()=>undoRemotePlan(r.state,Date.parse(d+'T08:30:00+02:00')),/iniziato|trascorsa/);
});
test('schema 2 rejects past, overlapping, stale, completed and forbidden fields atomically',async()=>{
 const {state,doc}=await fixture();state.template=Object.fromEntries(Array.from({length:7},(_,i)=>[i,[]]));
 state.backlog=[{id:'existing',text:'Old fixture',act:'vita',priority:'P2',due:'',done:false,at:1},{id:'completed',text:'Done fixture',act:'atp',priority:'P1',done:true,completedAt:1,at:1}];
 state.dateOverrides[d]=[{id:'fixed',start:'12:00',end:'13:00',act:'pausa',fixed:true}];
 doc.schema=2;doc.plan.days=[{date:d,expectedBlocks:structuredClone(state.dateOverrides[d]),blocks:[{id:'study',start:'08:00',end:'12:00',act:'atp'},...state.dateOverrides[d]]}];
 doc.task_changes=[{id:'existing',expected:taskProjection(state,state.backlog[0]),changes:{text:'New fixture'}}];
 const before=JSON.stringify(state);
 for(const edit of [
 x=>x.plan.days[0].blocks.pop(),x=>x.plan.days[0].blocks[0].end='12:30',x=>x.plan.days[0].expectedBlocks=[],
 x=>{x.plan.days=[{date:'2026-10-19',expectedBlocks:[],blocks:[{id:'past',start:'07:20',end:'08:00',act:'routine'}]}]},
 x=>x.task_changes[0].changes.done=true,x=>x.task_changes[0].changes.remindAt=at,x=>x.task_changes[0].expected.text='Stale',
 x=>{x.task_changes[0].id='completed';x.task_changes[0].expected=taskProjection(state,state.backlog[1])},
 x=>x.task_changes.push({...x.task_changes[0]}),x=>x.plan.settings={remotePlans:true}
 ]){const p=structuredClone(doc);edit(p);assert.throws(()=>applyRemotePlan(state,p,at+2000));assert.equal(JSON.stringify(state),before);}
});

test('V3 durable patch survives unrelated edits and old acknowledged base, but rejects touched conflicts',async()=>{
 const {state,storage,doc,meta}=await fixture();state.template=Object.fromEntries(Array.from({length:7},(_,i)=>[i,[]]));state.campaigns=[];
 const base=await makeSnapshot(state,storage,at);const m={...meta,revision:base.snapshot.revision,data_hash:base.data_hash,synced_at:at};storage.setItem(PRIVATE_META,JSON.stringify(m));
 const future='2026-10-23',late=Date.parse('2026-10-22T11:00:00+02:00');
 const p={...doc,schema:3,base_revision:m.revision,base_data_hash:m.data_hash,expires_at:null,plan:{format:'aurelius-plan-patch',version:2,id:doc.update_id,days:[{date:d,expectedBlocks:[],blocks:[{id:'expired',start:'08:00',end:'12:00',act:'atp'}]},{date:future,expectedBlocks:[],blocks:[{id:'future',start:'08:00',end:'12:00',act:'atp'}]}]}};
 state.settings.sound=!state.settings.sound;storage.setItem(KEY,JSON.stringify(state));
 const r=await receiveRemotePlan(state,storage,'https://worker.test',{now:late,clock:()=>late,fetchImpl:async()=>Response.json({status:'ready',update:p})});
 assert.equal(r.status,'ready');assert.deepEqual(r.skippedDates,[d]);assert.equal(r.state.dateOverrides[d],undefined);assert.equal(r.state.dateOverrides[future][0].id,'future');assert.equal(r.state.settings.sound,state.settings.sound);assert.equal(r.state.remotePlanReceipt.changed,true);
 checkRemoteBase(p,{client_id:m.client_id,revision:m.revision+1,data_hash:'b'.repeat(64),captured_at:late});
 assert.throws(()=>checkRemoteBase(p,{client_id:m.client_id,revision:m.revision-1,data_hash:m.data_hash,captured_at:at}));
 const conflict=structuredClone(state);conflict.dateOverrides[future]=[{id:'local',start:'09:00',end:'10:00',act:'vita'}];assert.throws(()=>applyRemotePlan(conflict,p,late),/Conflitto/);
 const legacy={...p,schema:2,expires_at:at+3600000};assert.throws(()=>validateRemotePlan(legacy,late));
 assert.throws(()=>validateRemotePlan({...p,expires_at:late+3600000},late));
});
test('V3 late current-day edit is not backdated; independent future day and explicit task completion apply',async()=>{
 const {state,doc}=await fixture();state.template=Object.fromEntries(Array.from({length:7},(_,i)=>[i,[]]));state.campaigns=[];
 state.backlog=[{id:'duty',text:'Task',act:'atp',priority:'P1',done:false,at:1}];
 const today='2026-10-19',future='2026-10-20';state.dateOverrides[today]=[{id:'old',start:'08:00',end:'12:00',act:'atp'}];
 const p={...doc,schema:3,expires_at:null,plan:{format:'aurelius-plan-patch',version:2,id:doc.update_id,days:[{date:today,expectedBlocks:state.dateOverrides[today],blocks:[{id:'rewrite',start:'09:00',end:'11:00',act:'vita'}]},{date:future,expectedBlocks:[],blocks:[{id:'new',start:'08:00',end:'12:00',act:'atp'}]}]},task_changes:[{id:'duty',expected:taskProjection(state,state.backlog[0]),changes:{done:true,completedAt:at+1000}}]};
 const r=applyRemotePlan(state,p,at+2000);assert.deepEqual(r.skippedDates,[today]);assert.deepEqual(r.state.dateOverrides[today],state.dateOverrides[today]);assert.equal(r.state.dateOverrides[future][0].id,'new');assert.equal(r.state.backlog[0].done,true);assert.equal(r.state.backlog[0].completedAt,at+1000);assert.deepEqual(r.state.entries,state.entries);assert.equal(applyRemotePlan(r.state,p,at+2000).alreadyApplied,true);
 const lateOnly={...p,plan:{...p.plan,days:[p.plan.days[0]]},task_changes:[]};const n=applyRemotePlan(state,lateOnly,at+2000);assert.equal(n.changed,false);assert.equal(n.state.remotePlanReceipt.changed,false);assert.deepEqual(n.state.dateOverrides,state.dateOverrides);
 const bad=structuredClone(p);bad.task_changes[0].changes.completedAt=at+3000;assert.throws(()=>applyRemotePlan(state,bad,at+2000));
 const protectedState=structuredClone(state);protectedState.dateOverrides[today][0].fixed=true;const protectedDoc=structuredClone(p);protectedDoc.plan.days[0].expectedBlocks=protectedState.dateOverrides[today];assert.throws(()=>applyRemotePlan(protectedState,protectedDoc,at+2000),/fisso/);
});

test('V4 declares conservative past time, preserves timers, reopens explicitly and rejects overlapping writes',async()=>{
 const {state,doc}=await fixture(),now=at+2000;
 state.template=Object.fromEntries(Array.from({length:7},(_,i)=>[i,[]]));state.campaigns=[];
 state.dateOverrides['2026-10-19']=[{id:'slot',start:'08:00',end:'10:00',act:'atp'}];
 const {findOccurrence}=await import('../../src/schedule.js'),{accountingProjection,pending,effective}=await import('../../src/ledger.js');
 const occ=findOccurrence(state,'2026-10-19~08:00~slot');
 state.settings.trackFrom=occ.startMs;state.entries=[{id:'timer',act:'atp',start:occ.startMs,end:occ.startMs+30*60000,src:'timer',at:1,session:'t'}];
 const p={...doc,schema:4,expires_at:null,plan:{format:'aurelius-plan-patch',version:2,id:doc.update_id},operations:[{kind:'accounting.record',occ_id:occ.id,expected:accountingProjection(state,occ),allocations:[{act:'atp',minutes:30,maxMinutes:60}],close:true}]};
 const before=JSON.stringify(state),r=applyRemotePlan(state,p,now);
 assert.equal(JSON.stringify(state),before);assert.equal(r.operationsApplied,1);assert.equal(r.state.entries.length,2);assert.equal(r.state.entries[0].id,'timer');
 const e=r.state.entries[1];assert.equal(e.end-e.start,30*60000);assert.deepEqual(e.declaredRange,{min:30,max:60});assert.equal(e.approx,true);
 assert.equal(r.state.accounts[occ.id].unknownRemainder,true);assert.equal(pending(r.state,[occ],now).length,0);assert.equal(effective(r.state).reduce((n,x)=>n+x.e-x.s,0),60*60000);assert.equal(applyRemotePlan(r.state,p,now).alreadyApplied,true);assert.equal(sane(r.state),true);
 const id='reopen-fixture',reopenDoc={...p,update_id:id,plan:{...p.plan,id},operations:[{kind:'accounting.reopen',occ_id:occ.id,expected:accountingProjection(r.state,occ)}]};
 const back=applyRemotePlan(r.state,reopenDoc,now+1).state;assert.deepEqual(back.entries,state.entries);assert.equal(back.accounts[occ.id],undefined);assert.equal(pending(back,[occ],now+1).length,1);assert.equal(back.accountingCorrections.length,1);
 const bad=structuredClone(p);bad.operations[0].allocations=[];bad.operations[0].segments=[{act:'atp',start:occ.startMs,end:occ.startMs+60000}];assert.throws(()=>applyRemotePlan(state,bad,now),/sovrapposto/);assert.equal(JSON.stringify(state),before);
 const past={...p,update_id:'past-fixture',plan:{...p.plan,id:'past-fixture'},operations:[{kind:'accounting.record',occ_id:null,expected:null,segments:[{act:'atp',start:occ.endMs-60000,end:occ.endMs}]}]};assert.throws(()=>applyRemotePlan(r.state,past,now),/contabilizzato/);
});
test('V4 combines declaration, habit and completion and rejects future time, arbitrary settings and stale corrections atomically',async()=>{
 const {state,doc}=await fixture(),now=at+2000;state.campaigns=[];state.backlog=[{id:'duty',text:'Task',act:'atp',priority:'P1',done:false,at:1}];
 const p={...doc,schema:4,expires_at:null,plan:{format:'aurelius-plan-patch',version:2,id:doc.update_id},task_changes:[{id:'duty',expected:taskProjection(state,state.backlog[0]),changes:{done:true,completedAt:at+1000}}],operations:[{kind:'accounting.record',occ_id:null,expected:null,segments:[{act:'vita',start:at-120*60000,end:at-90*60000}]},{kind:'preferences.habit',habit:'shutdown',expected:state.settings.habits.shutdown,value:{enabled:true,time:'21:30'}}]};
 const before=JSON.stringify(state),r=applyRemotePlan(state,p,now);
 assert.equal(r.state.backlog[0].done,true);assert.equal(r.state.entries.length,2);assert.equal(r.state.settings.habits.shutdown.time,'21:30');assert.equal(r.state.remotePlanUndo,null);assert.equal(sane(r.state),true);
 for(const change of [x=>x.operations[1].habit='push',x=>x.operations[0].segments[0].end=now+1,x=>x.operations[1].expected={enabled:false,time:'21:45'}]){const bad=structuredClone(p);change(bad);assert.throws(()=>applyRemotePlan(state,bad,now));assert.equal(JSON.stringify(state),before);}
 const fix={...p,update_id:'fix-entry',plan:{...p.plan,id:'fix-entry'},task_changes:[],operations:[{kind:'accounting.reopen_entry',expected:r.state.entries[1]}]};assert.equal(applyRemotePlan(r.state,fix,now+1).state.entries.length,1);
 fix.operations[0].expected={...fix.operations[0].expected,act:'atp'};assert.throws(()=>applyRemotePlan(r.state,fix,now+1));
});

test('V5 permanent model changes preserve past and current days, overrides, and exact weekday guards',async()=>{
 const {state,doc}=await fixture(),now=at+2000;
 const {dayPlan,findOccurrence,changeWeeklyTemplate}=await import('../../src/schedule.js');
 state.campaigns=[];state.template=Object.fromEntries(Array.from({length:7},(_,i)=>[i,[]]));
 state.template[0]=[{id:'mon',start:'08:00',end:'10:00',act:'atp'}];state.template[1]=[{id:'tue',start:'08:00',end:'10:00',act:'atp'}];
 state.accounts['2026-10-19~08:00~mon']={status:'partial'};
 state.dateOverrides['2026-10-27']=[{id:'date',start:'12:00',end:'13:00',act:'vita'}];state.weekOverrides['2026-W45']={1:[{id:'week',start:'14:00',end:'15:00',act:'vita'}]};
 const blocks=[{id:'new',start:'09:00',end:'11:00',act:'atp'}],p={...doc,schema:5,expires_at:null,plan:{format:'aurelius-plan-patch',version:2,id:doc.update_id},operations:[{kind:'planning.template',changes:[{weekday:0,expectedBlocks:state.template[0],blocks},{weekday:1,expectedBlocks:state.template[1],blocks}]}]};
 const before=JSON.stringify(state),r=applyRemotePlan(state,p,now);
 assert.equal(JSON.stringify(state),before);assert.equal(r.state.remotePlanReceipt.template_effective_from,'2026-10-20');
 assert.equal(dayPlan(r.state,'2026-10-12').blocks[0].id,'mon');assert.equal(dayPlan(r.state,'2026-10-19').blocks[0].id,'mon');assert.equal(findOccurrence(r.state,'2026-10-19~08:00~mon').block.id,'mon');
 assert.equal(dayPlan(r.state,'2026-10-13').blocks[0].id,'tue');assert.equal(dayPlan(r.state,'2026-10-20').blocks[0].id,'new');assert.equal(dayPlan(r.state,'2026-10-27').blocks[0].id,'date');assert.equal(dayPlan(r.state,'2026-11-03').blocks[0].id,'week');
 assert.deepEqual(r.state.accounts,state.accounts);assert.deepEqual(r.state.entries,state.entries);assert.equal(sane(r.state),true);
 assert.equal(applyRemotePlan(r.state,p,now).alreadyApplied,true);
 const stale=structuredClone(p);stale.operations[0].changes[0].expectedBlocks=[];assert.throws(()=>applyRemotePlan(state,stale,now),/Modello cambiato/);
 assert.throws(()=>applyRemotePlan(state,{...p,schema:4},now));
 changeWeeklyTemplate(r.state,[{weekday:1,expectedBlocks:blocks,blocks:[{id:'newer',start:'10:00',end:'11:00',act:'atp'}]}],now);
 assert.equal(r.state.templateHistory.length,1);assert.equal(dayPlan(r.state,'2026-10-13').blocks[0].id,'tue');assert.equal(dayPlan(r.state,'2026-10-20').blocks[0].id,'newer');
 changeWeeklyTemplate(r.state,[{weekday:1,expectedBlocks:r.state.template[1],blocks:[]}],Date.parse('2026-10-21T10:00:00+02:00'));
 assert.equal(r.state.templateHistory.length,2);assert.equal(dayPlan(r.state,'2026-10-20').blocks[0].id,'newer');assert.deepEqual(dayPlan(r.state,'2026-11-10').blocks,[]);
});
test('V5 combines permanent model and explicit day edits; rejects overnight conflicts and recorded future blocks',async()=>{
 const {state,doc}=await fixture(),now=at+2000;
 const {dayPlan,changeWeeklyTemplate}=await import('../../src/schedule.js');
 state.campaigns=[];state.template=Object.fromEntries(Array.from({length:7},(_,i)=>[i,[]]));
 state.template[1]=[{id:'old',start:'08:00',end:'10:00',act:'atp'}];
 const changes=[{weekday:1,expectedBlocks:state.template[1],blocks:[{id:'new',start:'09:00',end:'11:00',act:'atp'}]}];
 const p={...doc,schema:5,expires_at:null,plan:{format:'aurelius-plan-patch',version:2,id:doc.update_id,days:[{date:'2026-10-20',expectedBlocks:state.template[1],blocks:[{id:'special',start:'12:00',end:'13:00',act:'vita'}]}]},operations:[{kind:'planning.template',changes}]};
 const r=applyRemotePlan(state,p,now);assert.equal(dayPlan(r.state,'2026-10-20').blocks[0].id,'special');assert.equal(dayPlan(r.state,'2026-10-27').blocks[0].id,'new');
 const future=structuredClone(state);future.accounts['2026-10-27~08:00~old']={status:'all'};assert.throws(()=>changeWeeklyTemplate(future,changes,now),/registrato/);
 const overnight=structuredClone(state);overnight.dateOverrides['2026-10-26']=[{id:'night',start:'23:00',end:'10:00',act:'vita'}];assert.throws(()=>changeWeeklyTemplate(overnight,changes,now),/Sovrapposizione/);
 const fixed=structuredClone(state);fixed.template[1][0].fixed=true;assert.throws(()=>changeWeeklyTemplate(fixed,[{...changes[0],expectedBlocks:fixed.template[1]}],now),/fisso/);
});
