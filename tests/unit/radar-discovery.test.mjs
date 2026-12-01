import test from 'node:test';
import assert from 'node:assert/strict';
import {collect,normalize,sources,windowFor} from '../../tools/radar-discovery.mjs';
const now=Date.parse('2026-12-01T14:00:00Z'), since=Date.parse('2026-11-30T00:00:00Z');
const fresh='2026-12-01T03:40:00Z';
test('Step 5 API-only listing is a candidate, not an open-weight release',()=>{
 const r=normalize('catalog',[{id:'stepfun/step-5',name:'Step 5',created:Date.parse(fresh)/1000}],{},now,since);
 assert.equal(r.items.length,1);assert.equal(r.items[0].event,'provider-listing');
 assert.equal(r.items[0].date,fresh.replace('Z','.000Z'));assert.equal(r.items[0].url,'https://openrouter.ai/stepfun/step-5');
 assert.ok(sources().some(s=>s.lab==='stepfun-ai'));assert.ok(sources().some(s=>s.kind==='catalog'));
});
test('HF creation and revision are distinct and never use the other timestamp',()=>{
 const model={id:'Qwen/test',createdAt:'2026-11-01T00:00:00Z',lastModified:fresh,sha:'a'.repeat(40)};
 assert.equal(normalize('hf-created',[model],{lab:'Qwen'},now,since).items.length,0);
 const updated=normalize('hf-updated',[model],{lab:'Qwen'},now,since).items[0];
 assert.equal(updated.event,'model-card-or-repo-updated');assert.ok(updated.key.endsWith(model.sha));
 assert.equal(normalize('hf-created',[{...model,createdAt:null}],{lab:'Qwen'},now,since).invalid,1);
});
test('GitHub uses publication not creation; drafts ignored; malformed and future rejected',()=>{
 const r=normalize('github',[{tag_name:'v2',created_at:'2026-10-01',published_at:fresh,prerelease:true},{tag_name:'draft',draft:true},{tag_name:'bad',published_at:null},{tag_name:'future',published_at:'2027-01-01'}],{repo:'a/b'},now,since);
 assert.equal(r.items.length,1);assert.equal(r.items[0].prerelease,true);assert.equal(r.invalid,2);
});
test('window overlaps; stale gap is explicit',()=>{
 assert.equal(windowFor({},now).since,'2026-11-30T14:00:00.000Z');
 assert.equal(windowFor({last_success_at:'2026-11-30T16:00:56Z'},now).since,'2026-11-28T16:00:56.000Z');
 assert.equal(windowFor({last_success_at:'2026-10-01T00:00:00Z'},now).gap,true);
});
test('partial coverage preserves valid candidates and token stays on GitHub',async()=>{
 const registry=[{key:'broken',kind:'github',repo:'a/b',url:'https://api.github.com/repos/a/b/releases'},{key:'provider',kind:'catalog',url:'https://openrouter.ai/api/v1/models'}];
 const result=await collect({}, {now,token:'secret',registry,fetchImpl:async(url,opts)=>{
  assert.equal(opts.redirect,'error');
  if(url.includes('api.github.com')){assert.equal(opts.headers.Authorization,'Bearer secret');return new Response('',{status:429});}
  assert.equal(opts.headers.Authorization,undefined);return Response.json({data:[{id:'stepfun/step-5',created:Date.parse(fresh)/1000}]});
 }});
 assert.equal(result.coverage,'partial');assert.equal(result.candidates.length,1);assert.equal(result.sources[0].status,'failed');
 assert.ok(!JSON.stringify(result).includes('secret'));
});
test('saturated lists are partial and duplicates collapse',async()=>{
 const registry=[{key:'gh',kind:'github',repo:'a/b',url:'https://api.github.com/repos/a/b/releases'}];
 const rows=Array.from({length:100},()=>({tag_name:'v1',published_at:fresh}));
 const result=await collect({}, {now,registry,fetchImpl:async()=>Response.json(rows)});
 assert.equal(result.coverage,'partial');assert.equal(result.sources[0].capped,true);assert.equal(result.candidates.length,1);
});
