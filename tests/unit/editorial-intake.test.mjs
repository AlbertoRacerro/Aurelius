import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {publishEditorialIntake} from '../../tools/publish-editorial-intake.mjs';
import {loadEdition} from '../../src/editorial.js';
import worker from '../../editorial-fallback/worker.js';
const original = JSON.parse(await readFile('content/editions/2026-12-07.json','utf8'));
const date = '2026-12-08';
const e = {...original,date,articles:original.articles.map(a=>({...a,id:a.id+'-test'}))};
const save = (path,v) => writeFile(path,JSON.stringify(v));

test('partial draft is not eligible; completed copy publishes once and cannot overwrite',async t=>{
  const root = await mkdtemp(join(tmpdir(),'editorial-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,'editions'));
  const manifest=join(root,'manifest.json'),input=join(root,'delivery.json');
  const before={schema:1,latest:original.date,editions:[original.date]};
  await save(manifest,before);
  await save(join(root,'editions',original.date+'.json'),original);
  await save(input,{...e,articles:e.articles.slice(0,1)});
  const opts={root,input,date,today:date};
  await assert.rejects(publishEditorialIntake(opts),/Edizione non valida/);
  assert.deepEqual(JSON.parse(await readFile(manifest)),before);
  await save(input,e);
  assert.equal(await publishEditorialIntake(opts),'ready_to_commit');
  assert.equal(await publishEditorialIntake(opts),'already_published');
  assert.deepEqual(JSON.parse(await readFile(join(root,'editions',date+'.json'))),e);
  assert.deepEqual(JSON.parse(await readFile(manifest)),{...before,latest:date,editions:[date,original.date]});
  await save(input,{...e,updated_at:'2026-12-08T09:00:00Z'});
  await assert.rejects(publishEditorialIntake(opts),/different/);
});

test('app reads verified D1 fallback only if same-day primary is absent',async()=>{
  const storage={getItem:()=>null,setItem:()=>{}};
  const env={EDITORIAL_DB:{prepare:()=>({bind:dateArg=>({first:async()=>dateArg===date?{edition_json:JSON.stringify(e)}:null})})}};
  const fallback='https://fallback.example/content/';
  let accesses=0;
  let primaryAvailable=false;
  const fetcher=async url=>{
    if(url.origin==='https://fallback.example'){accesses++; return worker.fetch(new Request(url),env);}
    if(primaryAvailable && url.pathname.endsWith(date+'.json')) return Response.json(e);
    return new Response(null,{status:404});
  };
  assert.deepEqual(await loadEdition(storage,'https://primary.example/content/',date,fetcher,fallback),{edition:e,stale:false});
  assert.equal(accesses,1);
  primaryAvailable=true;
  assert.equal((await loadEdition(storage,'https://primary.example/content/',date,fetcher,fallback)).stale,false);
  assert.equal(accesses,1);
  assert.equal((await worker.fetch(new Request(fallback+'editions/'+date+'.json',{method:'PUT'}),env)).status,405);
});
