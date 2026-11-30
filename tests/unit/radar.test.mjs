import test from 'node:test';
import assert from 'node:assert/strict';
import {validateRadar,validateRadarTransition,loadRadar,radarStatus} from '../../src/radar.js';
import {renderRadar} from '../../src/radar-view.js';
const at=Date.parse('2026-10-21T11:00:00Z'),iso=new Date(at).toISOString();
const empty={schema:1,status:'never',last_attempt_at:null,last_success_at:null,new_ids:[],items:[]};
const item={id:'fixture-release-v1',title:'Synthetic release',event_date:'2026-10-21',observed_at:iso,category:'inference',evidence:'official',summary:'Synthetic fixture only',why:'Example',limits:'No independent benchmark',test:'Run one fixture',sources:[{title:'Synthetic primary',url:'https://example.test/release',kind:'primary'}]};
const feed={schema:1,status:'ok',last_attempt_at:iso,last_success_at:iso,new_ids:[item.id],items:[item]};
test('initial, healthy, failed and stale radar statuses remain distinct',()=>{
 validateRadar(empty,at);validateRadar(feed,at);assert.match(radarStatus({doc:empty},at).label,/primo controllo/);
 assert.match(radarStatus({doc:feed},at).label,/1 novità/);
 const later=new Date(at+3600000).toISOString(),quiet={...feed,last_attempt_at:later,last_success_at:later,new_ids:[]};
 validateRadarTransition(feed,quiet,at+3600000);assert.match(radarStatus({doc:quiet},at+3600000).label,/Nessuna nuova/);
 const failed={...feed,status:'failed',last_attempt_at:later};validateRadarTransition(feed,failed,at+3600000);assert.match(radarStatus({doc:failed},at+3600000).label,/non riuscito/);
 assert.match(radarStatus({doc:feed},at+3*3600000).label,/non recente/);assert.match(radarStatus({doc:feed,networkError:true},at).label,/non verificabile/);
});
test('future dates, duplicate IDs, wrong evidence and malicious links fail closed',()=>{
 for(const edit of [x=>x.items.push(x.items[0]),x=>x.items[0].event_date='2026-10-22',x=>x.items[0].evidence='independent',x=>x.items[0].sources[0].url='javascript:alert(1)',x=>x.items[0].sources[0].url='https://127.0.0.1/private',x=>x.new_ids=[],x=>x.items[0].summary='<script>alert(1)</script>',x=>x.items[0].personal='private']){
  const d=structuredClone(feed);edit(d);assert.throws(()=>validateRadar(d,at));
 }
 const edited=structuredClone(feed);edited.items[0].summary='Different';assert.throws(()=>validateRadarTransition(feed,edited,at));
});
test('network failure or invalid/stale response never clears last verified feed; details finite and escaped',async()=>{
 const data=new Map(),storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)},url='https://example.test/content/';
 const good=await loadRadar(storage,url,{now:at,fetchImpl:async()=>Response.json(feed)});assert.equal(good.networkError,false);
 for(const fetchImpl of [async()=>{throw Error('offline')},async()=>Response.json(empty),async()=>Response.json({status:'fake'})]){
  const r=await loadRadar(storage,url,{now:at+1000,fetchImpl});assert.equal(r.networkError,true);assert.deepEqual(r.doc,feed);
 }
 const html=renderRadar(good,at);assert.match(html,/<details class="radar-details">/);assert.doesNotMatch(html,/data-act=.*refresh/i);assert.match(html,/Synthetic release/);assert.doesNotMatch(renderRadar(good,at,false,true),/Synthetic release/);
});

test('radar retains all 24 available entries and orders latest discoveries first',()=>{
 const items=Array.from({length:24},(_,i)=>({...item,id:'fixture-'+i,title:'Fixture item '+i,observed_at:new Date(at-i*60000).toISOString()})).reverse();
 const doc={...feed,items,new_ids:['fixture-0']};validateRadar(doc,at);
 const html=renderRadar({doc,networkError:false},at,true);
 assert.equal((html.match(/class="radar-item"/g)||[]).length,24);
 assert.ok(html.indexOf('Fixture item 0</h3>')<html.indexOf('Fixture item 23</h3>'));
});
