import test from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../../src/task-focus.js';
import * as T from '../../src/timer.js';
import {emptyState} from '../../src/model.js';
import {migrate,sane} from '../../src/store.js';
import {effective} from '../../src/ledger.js';
const M=60000, t=Date.parse('2026-10-19T10:00:00+02:00');
function fixture(){const s=emptyState();s.backlog=[{id:'objective',act:'atp',text:'Theory fixture',done:false}];return s;}
test('Pomodoro expiration never stops task, lunch pause excludes time, reload restores both clocks',()=>{
 const s=fixture();F.startTask(s,'objective',t,{focusMin:25,breakMin:5});
 assert.throws(()=>F.startTask(s,'objective',t),/timer/);assert.throws(()=>T.start(s,'atp',25,t),/timer/);
 assert.equal(F.clocks(s.taskFocus,t+30*M).leftMs,0);
 assert.equal(F.clocks(s.taskFocus,t+30*M).elapsedMs,30*M);assert.equal(s.backlog[0].done,false);
 F.changePhase(s,'break',t+30*M);F.changePhase(s,'focus',t+35*M);
 F.changePhase(s,'paused',t+45*M);
 const copy=migrate(JSON.parse(JSON.stringify(s)));assert.equal(sane(copy),true);
 assert.equal(F.clocks(copy.taskFocus,t+105*M).elapsedMs,45*M);
 F.changePhase(copy,'focus',t+105*M);
 assert.equal(F.clocks(copy.taskFocus,t+105*M).leftMs,15*M);
 const r=F.finishTask(copy,t+125*M,{complete:true});
 assert.equal(r.focusMs,60*M);assert.equal(r.breakMs,5*M);assert.equal(r.elapsedMs,65*M);
 assert.equal(copy.backlog[0].done,true);assert.equal(copy.entries.length,0);assert.equal(sane(copy),true);
});
test('explicit credit is idempotent and existing ledger wins, no duplicate minutes',()=>{
 const s=fixture();F.startTask(s,'objective',t);const r=F.finishTask(s,t+40*M,{complete:true});
 s.entries.push({id:'other',act:'poci',start:t+10*M,end:t+20*M,at:t});
 assert.throws(()=>F.creditRun(s,r.id,41,t+40*M),/Minuti/);
 assert.equal(F.creditRun(s,r.id,40,t+40*M),30);
 assert.equal(F.creditRun(s,r.id,40,t+40*M),0);
 assert.equal(effective(s).reduce((a,x)=>a+(x.e-x.s)/M,0),40);
 assert.equal(sane(s),true);
});
test('forgotten overnight timer cannot silently complete or create hours',()=>{
 const s=fixture();F.startTask(s,'objective',t);const later=t+24*60*M;
 assert.equal(F.stale(s.taskFocus,later),true);
 assert.throws(()=>F.finishTask(s,later,{complete:true}),/Conferma/);
 assert.equal(s.entries.length,0);assert.equal(s.backlog[0].done,false);
 const r=F.finishTask(s,later,{confirmedEnd:t+15*M});
 assert.equal(r.focusMs,15*M);assert.equal(s.backlog[0].done,false);assert.equal(s.entries.length,0);
});
test('malformed persistence and incompatible old clock rejected',()=>{
 const s=fixture();F.startTask(s,'objective',t);
 const bad=structuredClone(s);bad.taskFocus.phaseAt=t-1;assert.equal(sane(bad),false);
 const old=structuredClone(s);old.timer={};assert.equal(sane(old),false);
 const run=F.finishTask(s,t+25*M);run.elapsedMs=99;assert.equal(sane(s),false);
});
