import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState} from '../../src/model.js';
import {applyPlanPatch} from '../../src/plan-import.js';
import {campaignCapacity,planCampaign,replanCampaigns,campaignProgress,validCampaignState} from '../../src/campaign.js';
import {sane,migrate} from '../../src/store.js';
const at=Date.parse('2026-10-19T10:00:00+02:00'),d1='2026-10-20',d2='2026-10-21';
function fixture(){const s=emptyState();for(let i=0;i<7;i++)s.template[i]=[];s.entries=[{id:'history',act:'atp',start:at-3600000,end:at-1800000,at:1}];return s;}
function objective(id,minutes,prerequisites=[]){return {id,act:'atp',text:'Theory fixture '+id,campaignId:'exam-fixture',stage:'coverage',criterion:'Explain the verified concept',estimatedMinutes:minutes,estimateMin:Math.max(1,minutes-10),estimateMax:minutes+20,scheduledDate:null,due:d2,prerequisites,lockedDate:false};}
function patch(){return {format:'aurelius-plan-patch',version:2,id:'fixture-plan',campaigns:[{expectedRevision:null,campaign:{id:'exam-fixture',act:'atp',title:'Exam fixture',why:'Example',planThrough:d2,active:true,autoPlan:true,revision:1,milestones:[{id:'first',kind:'first-pass',label:'First pass',date:d2},{id:'mock',kind:'simulation',label:'Simulation',date:'2026-10-25'}]}}],objectives:[objective('first',60),objective('second',50,['first']),objective('too-large',100,['second'])],days:[{date:d1,expectedBlocks:[],blocks:[{id:'slot1',start:'09:00',end:'11:00',act:'atp'},{id:'break1',start:'11:00',end:'12:00',act:'pausa',fixed:true}]},{date:d2,expectedBlocks:[],blocks:[{id:'slot2',start:'09:00',end:'10:00',act:'atp'}]}]};}
test('campaign import is atomic and bounded, first pass is not mastery, residual remains unscheduled',()=>{
 const s=fixture(),p=patch(),before=JSON.stringify(s);
 const r=applyPlanPatch(s,p,at);assert.equal(JSON.stringify(s),before);
 assert.equal(r.backlogAdded,3);assert.equal(r.daysEdited,2);assert.equal(r.campaignsAdded,1);
 assert.deepEqual(r.state.entries,s.entries);assert.deepEqual(r.state.backlog.map(x=>x.scheduledDate),[d1,d1,null]);
 assert.deepEqual(campaignProgress(r.state,'exam-fixture'),{total:3,done:0,coverage:3,covered:0,unplanned:1});
 assert.deepEqual(campaignCapacity(r.state,r.state.campaigns[0],at),{'2026-10-19':0,[d1]:120,[d2]:60});
 assert.equal(planCampaign(r.state,'exam-fixture',at).unplanned[0].reason,'Capacità insufficiente');
 assert.equal(applyPlanPatch(r.state,p,at).alreadyApplied,true);
 assert.equal(sane(r.state),true);assert.equal(sane(migrate(structuredClone(r.state))),true);
});
test('stale revision, invalid date, cycle, backdated slot and past rewrite reject whole patch',()=>{
 const s=fixture(),before=JSON.stringify(s);
 for(const modify of [
  p=>p.campaigns[0].expectedRevision=2,
  p=>p.campaigns[0].campaign.milestones[0].date='2026-02-30',
  p=>p.objectives[0].prerequisites=['second'],
  p=>p.days[0].expectedBlocks=[{id:'other'}],
  p=>{p.days[0].date='2026-10-19';p.days[0].blocks[0].start='08:00';},
 ]){const p=patch();modify(p);assert.throws(()=>applyPlanPatch(s,p,at));assert.equal(JSON.stringify(s),before);}
});
test('future fixed block, completed and running objective cannot be moved; no stale overwrite',()=>{
 const s=applyPlanPatch(fixture(),patch(),at).state;
 const p={format:'aurelius-plan-patch',version:2,id:'update',days:[{date:d1,expectedBlocks:s.dateOverrides[d1],blocks:[]}]};
 assert.throws(()=>applyPlanPatch(s,p,at),/fisso/);
 s.backlog[0].done=true;
 const m={format:'aurelius-plan-patch',version:2,id:'move',moves:[{id:'first',expectedScheduledDate:d1,scheduledDate:d2,lockedDate:true}]};
 assert.throws(()=>applyPlanPatch(s,m,at),/completato/);
 assert.equal(s.backlog[0].scheduledDate,d1);
});
test('auto replan after a day is missed leaves fixed tasks and the ledger untouched',()=>{
 const s=applyPlanPatch(fixture(),patch(),at).state;
 s.backlog[0].done=true;
 const late=Date.parse('2026-10-21T08:00:00+02:00');
 assert.equal(replanCampaigns(s,late),true);
 assert.equal(s.backlog[0].scheduledDate,d1);assert.equal(s.backlog[1].scheduledDate,d2);
 assert.equal(s.backlog[2].scheduledDate,null);assert.equal(s.entries.length,1);
 assert.equal(replanCampaigns(s,late),false);
});
test('safe provisional replacement never overwrites a date or weekly override',()=>{
 const s=emptyState(),p={format:'aurelius-plan-patch',version:2,id:'routine',days:[{date:d1,expectedBlocks:null,replaceProvisional:true,blocks:[{id:'new',start:'08:00',end:'12:00',act:'atp'}]}]};
 assert.equal(applyPlanPatch(s,p,at).state.dateOverrides[d1][0].id,'new');
 s.dateOverrides[d1]=[];assert.throws(()=>applyPlanPatch(s,p,at),/provvisori/);
});
