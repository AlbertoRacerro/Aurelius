import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {makeSnapshot} from '../../src/private-sync.js';
import {emptyState} from '../../src/model.js';
import {b64uEncode} from '../src/webpush.js';
test('runtime authenticates device and delivers only private, unchanged, opted-in objective patches',async()=>{
 const token='synthetic-personal-token-1234567890',device='synthetic-device-token-1234567890',files=new Map(),storage=new Map(),store={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)};
 const state=emptyState();state.settings.push={token:device};state.settings.remotePlans=true;
 const now=Date.now(),date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(now+86400000);
 state.campaigns=[{id:'course',act:'atp',title:'Fixture',why:'Example',planThrough:date,active:true,autoPlan:true,revision:1,milestones:[]}];
 let isPrivate=true,redirect=false;
 const mf=new Miniflare(convertV4MiniflareOptions({
 modulesRoot:fileURLToPath(new URL('../../',import.meta.url)),
 modules:['worker/src/index.js','worker/src/private-sync.js','src/private-sync-contract.js','src/remote-plan-contract.js','src/remote-plan-undo.js','src/plan-import.js','src/store.js','src/todos.js','src/campaign.js','src/task-focus.js','src/ledger.js','src/model.js','src/ideas.js','src/schedule.js','src/time.js','worker/src/personal.js','worker/src/editorial.js','worker/src/webpush.js','src/inbox-contract.js','src/editorial-contract.js'].map(path=>({type:'ESModule',path:fileURLToPath(new URL('../../'+path,import.meta.url))})),
 compatibilityDate:'2026-10-01',d1Databases:['DB'],bindings:{PERSONAL_TOKEN:token,GITHUB_PERSONAL_TOKEN:'synthetic-github-token',PERSONAL_REPO:'AlbertoRacerro/-Aurelius-Personal'},
 outboundService:async request=>{
  const u=new URL(request.url);assert.equal(u.hostname,'api.github.com');
  if(redirect)return new Response(null,{status:302,headers:{location:'https://unexpected.example/private'}});
  if(!u.pathname.includes('/contents/'))return Response.json({private:isPrivate});
  if(request.method==='PUT'){const b=await request.json();files.set(u.pathname,{content:b.content,sha:'snapshot-sha'});return Response.json({content:{sha:'snapshot-sha'}});}
  return files.has(u.pathname)?Response.json(files.get(u.pathname)):Response.json({},{status:404});
 }
 }));
 try{
  const db=await mf.getD1Database('DB');for(const file of ['migrations/0003_personal.sql','migrations/0004_private_sync.sql','migrations/0005_private_client_bindings.sql'])await db.exec(readFileSync(new URL('../'+file,import.meta.url),'utf8').replace(/^--.*$/gm,'').replace(/\n/g,' '));
  await db.exec('CREATE TABLE devices (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL);');
  const hash=b64uEncode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(device))));
  await db.prepare('INSERT INTO devices(id,token_hash) VALUES (?,?)').bind('fixture-device',hash).run();
  const base=await makeSnapshot(state,store,now);
  const post=(path,b,auth=token)=>mf.dispatchFetch('https://worker.test/v1/personal/'+path,{method:'POST',headers:{authorization:'Bearer '+auth,'content-type':'application/json'},body:JSON.stringify(b)});
  const uploaded=await post('snapshot',{...base,device_token:device});assert.equal(uploaded.status,200,await uploaded.text());
  const client=base.snapshot.client_id;
  const req={client_id:client,device_token:device};
  assert.deepEqual(await (await post('plan',req)).json(),{status:'none'});
  const doc={schema:1,update_id:'fixture-plan',target_client_id:client,base_revision:base.snapshot.revision,base_captured_at:now,base_data_hash:base.data_hash,generated_at:now,expires_at:now+3600000,plan:{format:'aurelius-plan-patch',version:2,id:'fixture-plan',objectives:[{id:'new',act:'atp',text:'Theory fixture',campaignId:'course',stage:'coverage',criterion:'Explain the verified concept',estimatedMinutes:60,estimateMin:45,estimateMax:90,scheduledDate:null,due:date,prerequisites:[],lockedDate:false}]}};
  const path='/repos/AlbertoRacerro/-Aurelius-Personal/contents/planning/updates/'+client+'.json';
  const setDoc=d=>files.set(path,{content:Buffer.from(JSON.stringify(d)).toString('base64'),sha:'update-sha'});setDoc(doc);
  assert.equal((await post('plan',req,'wrong')).status,401);
  assert.equal((await post('plan',{...req,device_token:'wrong-device-token-1234567890'})).status,403);
  const ready=await post('plan',req);assert.equal(ready.status,200);assert.deepEqual(await ready.json(),{status:'ready',update:doc});assert.equal(files.size,2);
  setDoc({...doc,base_revision:doc.base_revision+1});assert.deepEqual(await (await post('plan',req)).json(),{status:'stale'});setDoc(doc);
  // Simulate an already acknowledged snapshot retained for two days, not a new stale upload.
  const old=await makeSnapshot(state,store,now-2*86400000),oldBase={...old.snapshot,context:JSON.parse(Buffer.from(files.get('/repos/AlbertoRacerro/-Aurelius-Personal/contents/state/'+client+'.json').content,'base64').toString()).context,context_hash:old.context_hash,data_hash:old.data_hash};
  // Derive the old context at its capture time, exactly like the real upload.
  const {planningContext}=await import('../../src/private-sync-contract.js');oldBase.context=planningContext(oldBase.state,oldBase.captured_at);
  const statePath='/repos/AlbertoRacerro/-Aurelius-Personal/contents/state/'+client+'.json';files.set(statePath,{content:Buffer.from(JSON.stringify(oldBase)).toString('base64'),sha:'old-sha'});
  await db.prepare('UPDATE private_clients SET revision=?,context_hash=?,captured=?,sha=? WHERE client=?').bind(oldBase.revision,oldBase.context_hash,oldBase.captured_at,'old-sha',client).run();
  const durable={...doc,schema:3,base_revision:oldBase.revision,base_captured_at:oldBase.captured_at,base_data_hash:oldBase.data_hash,generated_at:oldBase.captured_at,expires_at:null};setDoc(durable);
  assert.deepEqual(await (await post('plan',req)).json(),{status:'ready',update:durable});
  const v4={...durable,schema:4,plan:{format:'aurelius-plan-patch',version:2,id:durable.update_id},operations:[{kind:'accounting.record',occ_id:null,expected:null,segments:[{act:'atp',start:now-7200000,end:now-3600000}]}]};setDoc(v4);
  assert.deepEqual(await (await post('plan',req)).json(),{status:'ready',update:v4});
  const v5={...v4,schema:5,operations:[{kind:'planning.template',changes:[{weekday:0,expectedBlocks:state.template[0],blocks:[{id:'new-week',start:'08:00',end:'09:00',act:'atp'}]}]}]};setDoc(v5);
  assert.deepEqual(await (await post('plan',req)).json(),{status:'ready',update:v5});
  const cap4={...oldBase,plan_protocol:4};files.set(statePath,{content:Buffer.from(JSON.stringify(cap4)).toString('base64'),sha:'old-sha'});assert.deepEqual(await (await post('plan',req)).json(),{status:'none'});
  files.set(statePath,{content:Buffer.from(JSON.stringify(oldBase)).toString('base64'),sha:'old-sha'});setDoc(v4);
  const cap3={...oldBase,plan_protocol:3};files.set(statePath,{content:Buffer.from(JSON.stringify(cap3)).toString('base64'),sha:'old-sha'});assert.deepEqual(await (await post('plan',req)).json(),{status:'none'});
  files.set(statePath,{content:Buffer.from(JSON.stringify(oldBase)).toString('base64'),sha:'old-sha'});
  const noCapability={...oldBase};delete noCapability.plan_protocol;files.set(statePath,{content:Buffer.from(JSON.stringify(noCapability)).toString('base64'),sha:'old-sha'});assert.deepEqual(await (await post('plan',req)).json(),{status:'none'});
  files.set(statePath,{content:Buffer.from(JSON.stringify(oldBase)).toString('base64'),sha:'old-sha'});
  isPrivate=false;assert.equal((await post('plan',req)).status,503);isPrivate=true;
  redirect=true;assert.equal((await post('plan',req)).status,503);
 }finally{await mf.dispose();}
});
