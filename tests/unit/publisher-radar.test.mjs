import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { applyRadarSlot, publishRadar } from '../../tools/publisher-radar.mjs';

const now=Date.parse('2026-12-06T09:00:00Z');
const at='2026-12-06T08:35:00Z', file='20261206T0835Z.json';
const base={schema:1,status:'never',last_attempt_at:null,last_success_at:null,new_ids:[],items:[]};
const item={id:'proof-release',title:'Release aggiornata',event_date:'2026-12-06',category:'inference',
 evidence:'official',summary:'Aggiornamento annunciato',why:'Rilevante',limits:'Da replicare',
 test:'Verifica con suite esistente',sources:[{title:'Note di rilascio',url:'https://example.com/v2',kind:'primary'}]};
const batch={schema:1,slot_at:at,coverage:'partial',outcome:'news',items:[item]};

test('accepts verified delta in partial collection and labels only true new items',()=>{
 const {feed,result}=applyRadarSlot(base,batch,file,now);
 assert.equal(result,'news');assert.equal(feed.last_success_at,at);
 assert.deepEqual(feed.new_ids,[item.id]);assert.equal(feed.items[0].observed_at,at);
 assert.equal(applyRadarSlot(feed,batch,file,now).feed,feed);
});

test('rejects fake no-news, future timestamps and unexpected fields',()=>{
 assert.throws(()=>applyRadarSlot(base,{...batch,outcome:'no_news',items:[]},file,now),/Misleading/);
 assert.throws(()=>applyRadarSlot(base,batch,file,now-3600000),/slot/);
 assert.throws(()=>applyRadarSlot(base,{...batch,workflow:'x'},file,now),/schema/);
});

test('keeps prior feed on incomplete input; deduplicates verified source',()=>{
 const {feed}=applyRadarSlot(base,batch,file,now);
 const next={...batch,slot_at:'2026-12-06T08:45:00Z'};
 assert.equal(applyRadarSlot(feed,{...next,outcome:'incomplete',items:[]},'20261206T0845Z.json',now).feed,feed);
 const dup=applyRadarSlot(feed,{...next,items:[{...item,id:'same-release'}]},'20261206T0845Z.json',now);
 assert.equal(dup.result,'partial_without_verified_delta');assert.equal(dup.feed,feed);
});

test('malformed package does not block valid delivery; repeat is byte-for-byte no-op',async()=>{
 const root=await mkdtemp(join(tmpdir(),'aurelius-'));
 try {
   const intake=join(root,'intake'), feed=join(root,'feed.json');
   await mkdir(intake);
   await writeFile(feed,JSON.stringify(base));
   await writeFile(join(intake,'20261206T0825Z.json'),'{bad');
   await writeFile(join(intake,file),JSON.stringify(batch));
   const first=await publishRadar(feed,intake,true,now), published=await readFile(feed,'utf8');
   assert.equal(first.changed,true);assert.equal(first.results[0].status,'rejected');
   assert.equal((await publishRadar(feed,intake,true,now)).changed,false);
   assert.equal(await readFile(feed,'utf8'),published);
 } finally {await rm(root,{recursive:true,force:true});}
});
