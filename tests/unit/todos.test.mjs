import test from 'node:test';
import assert from 'node:assert/strict';
import { orderedTasks, normalizeTaskInput, taskPriority, moveTask, validWants, taskImportance } from '../../src/todos.js';
import { emptyState } from '../../src/model.js';

const tasks = [
  { id: 'a', text: 'Lavare vestiti', act: 'vita', priority: 'P1', due: '2026-10-25', done: false, at: 4 },
  { id: 'b', text: 'Costumi Halloween', act: 'vita', priority: 'P0', due: '2026-10-21', done: false, at: 2 },
  { id: 'c', text: 'Pulire camera', act: 'vita', priority: 'P1', due: '2026-10-20', done: false, at: 1 },
  { id: 'd', text: 'Contattare un amico', act: 'vita', priority: 'P3', done: true, at: 3 },
  { id: 'e', text: 'Consulenza dicembre', act: 'bluerev', priority: 'D', done: false, at: 5 },
];
test('sorts open tasks by priority and within priority by due date; completed separate', () => {
  assert.deepEqual(orderedTasks(tasks).map(x => x.id), ['b','c','a','e']);
  assert.deepEqual(orderedTasks(tasks,'done').map(x => x.id), ['d']);
  assert.deepEqual(orderedTasks(tasks,'all').map(x => x.id), ['b','c','a','e','d']);
});
test('old backlog entries missing priority default to flexible', () => {
  assert.equal(taskPriority({ id: 'legacy' }), 'P3');
});
test('new and edited personal tasks require valid fields', () => {
  const acts = emptyState().activities;
  assert.deepEqual(normalizeTaskInput({ text:'  Pulire camera  ', priority:'P1', act:'vita', due:'2026-10-25' },acts),
    { text:'Pulire camera',priority:'P1',act:'vita',due:'2026-10-25' });
  assert.throws(() => normalizeTaskInput({text:'',act:'vita'},acts), /testo/);
  assert.throws(() => normalizeTaskInput({text:'ok',priority:'P9',act:'vita'},acts), /Priorità/);
  assert.throws(() => normalizeTaskInput({text:'ok',priority:'P2',act:'???'},acts), /Categoria/);
  assert.throws(() => normalizeTaskInput({text:'ok',priority:'P2',act:'vita',due:'2026-02-30'},acts), /Scadenza/);
});

test('optional numeric importance orders tasks and legacy priority remains stable',()=>{
 const acts=emptyState().activities;
 const a=normalizeTaskInput({text:'a',act:'atp',priority:'P1',importance:'9.5',intent:'must'},acts);
 const b=normalizeTaskInput({text:'b',act:'poci',priority:'P1',importance:'10'},acts);
 assert.equal(taskImportance(a),9.5);
 assert.deepEqual(orderedTasks([{...a,id:'a'},{...b,id:'b'}]).map(t=>t.id),['b','a']);
 assert.throws(()=>normalizeTaskInput({text:'x',act:'vita',importance:'9.3'},acts),/numerica/);
});
test('move into Voglio preserves exact identity and suspended deadlines, excludes planner and push context',async()=>{
 const {planningContext}=await import('../../src/private-sync-contract.js');
 const {reminderItems}=await import('../../src/reminders.js');
 const {startTask,finishTask}=await import('../../src/task-focus.js');
 const {sane}=await import('../../src/store.js');
 const s=emptyState(),now=Date.parse('2026-10-19T10:00:00+02:00');
 const original={id:'optional',act:'bluerev',text:'Optional fixture',priority:'P1',due:'2026-10-20',done:false,at:1,sourceNote:'synthetic',remindAt:now+3600000};
 s.backlog.push({...original});
 assert.equal(moveTask(s,'optional','want'),true);assert.equal(moveTask(s,'optional','want'),false);
 assert.deepEqual(s.wants[0],{...original,intent:'want'});assert.equal(s.backlog.length,0);assert.equal(validWants(s),true);assert.equal(sane(s),true);
 assert.equal(planningContext(s,now).tasks.length,0);assert.equal(reminderItems(s,now,'https://example.test/').some(r=>r.body===original.text),false);
 startTask(s,'optional',now);assert.throws(()=>moveTask(s,'optional','must'),/timer/);
 finishTask(s,now+600000,{complete:true});assert.equal(s.wants[0].done,true);assert.equal(s.entries.length,0);
 assert.equal(moveTask(s,'optional','must'),true);assert.equal(s.backlog[0].due,original.due);assert.equal(s.backlog[0].done,true);assert.equal(s.wants.length,0);
});
