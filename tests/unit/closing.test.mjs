import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState} from '../../src/model.js';
import {chatUrl,eveningSummary} from '../../src/closing.js';
import {reminderItems} from '../../src/reminders.js';
const at=Date.parse('2026-10-19T21:30:00+02:00');
test('evening summary uses actual, confirmed study only and does not mutate state',()=>{
 const s=emptyState();s.campaigns=[{id:'course',active:true}];s.backlog=[{id:'done',campaignId:'course',text:'Theory fixture',done:true,completedAt:at-1000},{id:'next',campaignId:'course',text:'Next fixture',done:false,scheduledDate:'2026-10-20'},{id:'unrelated',text:'Private note',done:true,completedAt:at-1000}];
 s.entries=[{id:'e1',act:'atp',start:at-7200000,end:at-3600000,at:1},{id:'e2',act:'atp',start:at-3600000,end:at-1800000,at:2,unconfirmed:true},{id:'e3',act:'lez-atp',start:at-1800000,end:at,at:3}];
 const before=JSON.stringify(s),r=eveningSummary(s,at);
 assert.equal(r.minutes,60);assert.equal(r.completed.length,1);assert.equal(r.next.length,1);assert.doesNotMatch(r.text,/Private note/);assert.equal(JSON.stringify(s),before);
});
test('chat URL rejects shares, lookalikes, credentials and arbitrary origins',()=>{
 assert.equal(chatUrl('https://chatgpt.com/c/abc-123'),'https://chatgpt.com/c/abc-123');assert.equal(chatUrl(''),'');
 for(const url of ['javascript:alert(1)','https://chatgpt.com.evil.example/c/abc','https://user@chatgpt.com/c/abc','https://chatgpt.com/share/abc','https://chatgpt.com/c/abc?token=secret'])assert.throws(()=>chatUrl(url));
});
test('shutdown reminder opens evening route without changing configured time',()=>{
 const s=emptyState(),items=reminderItems(s,at,'https://example.test/');const r=items.find(x=>x.title==='Chiudi il lavoro');assert.equal(r.url,'https://example.test/#chiusura');assert.equal(r.at,Date.parse('2026-10-19T21:45:00+02:00'));
});

test('pending overlapping timer never hides confirmed study in evening summary',()=>{
 const s=emptyState();s.entries=[{id:'confirmed',act:'atp',start:at-3600000,end:at,at:1},{id:'pending',act:'poci',start:at-1800000,end:at,at:2,unconfirmed:true}];
 assert.equal(eveningSummary(s,at).minutes,60);
});
