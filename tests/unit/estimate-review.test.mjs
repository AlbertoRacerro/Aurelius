import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState} from '../../src/model.js';
import * as F from '../../src/task-focus.js';
import {estimateReview} from '../../src/estimate-review.js';
const M=60000,t=Date.parse('2026-10-19T10:00:00+02:00');
test('review compares immutable initial estimate with measured completed attempts; no auto adjustment',()=>{
 const s=emptyState();s.backlog=[];
 for(let i=0;i<3;i++){const id='x'+i;s.backlog.push({id,act:'atp',text:id,campaignId:'fixture',stage:'coverage',estimatedMinutes:60,done:false});const start=t+i*90*M;F.startTask(s,id,start);F.changePhase(s,'break',start+30*M);F.finishTask(s,start+(45+i*15)*M,{complete:true});}
 s.backlog[0].estimatedMinutes=90;const before=JSON.stringify(s);
 const r=estimateReview(s,'2026-10-19','2026-10-25',t+300*M);
 assert.equal(r.length,1);assert.equal(r[0].count,3);assert.equal(r[0].medianRatio,1);assert.equal(r[0].minRatio,.75);assert.equal(r[0].maxRatio,1.25);assert.equal(JSON.stringify(s),before);
});
test('mixed estimates, legacy runs and reopened tasks are excluded; fewer than three cannot suggest a ratio',()=>{
 const s=emptyState();s.backlog=[{id:'a',act:'atp',text:'a',campaignId:'fixture',stage:'coverage',estimatedMinutes:60,done:false}];F.startTask(s,'a',t);const run=F.finishTask(s,t+30*M,{complete:true});
 assert.equal(estimateReview(s,'2026-10-19','2026-10-25',t+M*60)[0].medianRatio,null);
 delete run.estimateAtStart;assert.deepEqual(estimateReview(s,'2026-10-19','2026-10-25',t+60*M),[]);
});
