// Public content-only feed. Dates identify the event, not when a page happened to be consulted.
import {partsAt} from './time.js';
export const RADAR_CACHE='aurelius.radar.v1', RADAR_STALE_MS=150*60000, RADAR_MAX_BYTES=100000;
const ID=/^[a-z0-9][a-z0-9_-]{0,119}$/,DATE=/^\d{4}-\d{2}-\d{2}$/;
const only=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const text=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x)&&!/<\/?(?:script|iframe|object|svg|img|html|a)\b/i.test(x);
const stamp=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString().replace('.000Z','Z')===x.replace('.000Z','Z');
const date=x=>typeof x==='string'&&DATE.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
function https(x){try{const u=new URL(x);return typeof x==='string'&&x.length<=500&&u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!/^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.|\[)/i.test(u.hostname)&&!u.hostname.endsWith('.local');}catch{return false;}}
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
const kinds=['official','independent','author-claim'];
export function validateRadar(doc,now=Date.now()){
 assert(only(doc,['schema','status','last_attempt_at','last_success_at','new_ids','items'])&&doc.schema===1&&['never','ok','failed'].includes(doc.status)&&Array.isArray(doc.items)&&doc.items.length<=24&&Array.isArray(doc.new_ids)&&doc.new_ids.length<=24,'Radar non valido');
 assert(new TextEncoder().encode(JSON.stringify(doc)).length<=RADAR_MAX_BYTES,'Radar troppo grande');
 if(doc.status==='never'){assert(doc.last_attempt_at===null&&doc.last_success_at===null&&!doc.items.length&&!doc.new_ids.length,'Radar iniziale incoerente');return doc;}
 assert(stamp(doc.last_attempt_at)&&Date.parse(doc.last_attempt_at)<=now+300000,'Data controllo non valida');
 const success=doc.last_success_at;
 assert((success===null||stamp(success)&&Date.parse(success)<=Date.parse(doc.last_attempt_at))&&(doc.status!=='ok'||success===doc.last_attempt_at),'Stato controllo incoerente');
 if(success===null)assert(!doc.items.length&&!doc.new_ids.length,'Nessuna notizia senza controllo riuscito');
 const ids=new Set();
 for(const x of doc.items){
  assert(only(x,['id','title','event_date','observed_at','category','evidence','summary','why','limits','test','sources'])&&typeof x.id==='string'&&ID.test(x.id)&&!ids.has(x.id)&&text(x.title,140)&&date(x.event_date)&&stamp(x.observed_at)&&success!==null&&Date.parse(x.observed_at)<=Date.parse(success)&&x.event_date<=partsAt(Date.parse(x.observed_at),'Europe/Rome').date&&Date.parse(success)-Date.parse(x.observed_at)<=7*86400000&&['models','inference','agents','memory','hardware','science','other'].includes(x.category)&&kinds.includes(x.evidence)&&text(x.summary,500)&&text(x.why,350)&&text(x.limits,350)&&text(x.test,350)&&Array.isArray(x.sources)&&x.sources.length>=1&&x.sources.length<=4,'Scheda radar non valida');
  const urls=new Set();
  for(const s of x.sources){assert(only(s,['title','url','kind'])&&text(s.title,120)&&https(s.url)&&!urls.has(s.url)&&['primary','independent'].includes(s.kind),'Fonte radar non valida');urls.add(s.url);}
  assert(x.sources.some(s=>s.kind===(x.evidence==='independent'?'independent':'primary')),'Evidenza senza fonte corrispondente');
  ids.add(x.id);
 }
 assert(new Set(doc.new_ids).size===doc.new_ids.length&&doc.new_ids.every(id=>typeof id==='string'&&ids.has(id)),'Novità non presenti nel radar');
 assert(doc.new_ids.length===doc.items.filter(x=>x.observed_at===success).length&&doc.new_ids.every(id=>doc.items.find(x=>x.id===id).observed_at===success),'Novità non coerenti con il controllo');
 return doc;
}
export function validateRadarTransition(previous,next,now=Date.now()){
 validateRadar(next,now);if(!previous||previous.status==='never')return next;validateRadar(previous,now);
 assert(next.last_attempt_at&&Date.parse(next.last_attempt_at)>=Date.parse(previous.last_attempt_at),'Controllo obsoleto');
 if(next.last_attempt_at===previous.last_attempt_at)assert(JSON.stringify(next)===JSON.stringify(previous),'Controllo modificato senza nuova data');
 if(previous.last_success_at)assert(next.last_success_at&&Date.parse(next.last_success_at)>=Date.parse(previous.last_success_at),'Successo precedente perso');
 if(next.last_success_at===previous.last_success_at)assert(JSON.stringify(next.items)===JSON.stringify(previous.items)&&JSON.stringify(next.new_ids)===JSON.stringify(previous.new_ids),'Notizie alterate senza verifica riuscita');
 for(const x of next.items){const old=previous.items.find(a=>a.id===x.id);if(old)assert(JSON.stringify(old)===JSON.stringify(x),'ID notizia già usato per contenuto diverso');}
 return next;
}
function cached(storage,now){try{return validateRadar(JSON.parse(storage.getItem(RADAR_CACHE)||'null'),now);}catch{return null;}}
export async function loadRadar(storage,base,{now=Date.now(),fetchImpl=fetch}={}){
 const previous=cached(storage,now);
 try{
  const r=await fetchImpl(new URL('radar/feed.json',base),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000)});
  if(!r.ok)throw Error('Radar non disponibile');
  const raw=await r.text();if(new TextEncoder().encode(raw).length>RADAR_MAX_BYTES)throw Error('Radar troppo grande');
  const doc=validateRadarTransition(previous,JSON.parse(raw),now);
  try{storage.setItem(RADAR_CACHE,JSON.stringify(doc));}catch{/* cache best effort */}
  return {doc,networkError:false};
 }catch{return {doc:previous,networkError:true};}
}
export function radarStatus(result,now=Date.now()){
 const d=result?.doc;
 if(!result)return {label:'Verifica in corso',fresh:false};
 if(result.networkError)return {label:'Radar non verificabile in questo momento',fresh:false};
 if(!d||d.status==='never')return {label:'In attesa del primo controllo verificato',fresh:false};
 if(d.status==='failed')return {label:'Ultimo controllo non riuscito',fresh:false};
 if(!d.last_success_at||now-Date.parse(d.last_success_at)>RADAR_STALE_MS)return {label:'Ultima verifica non recente',fresh:false};
 return {label:d.new_ids.length?d.new_ids.length+' novità rilevanti nell’ultimo controllo':'Nessuna nuova notizia verificata nell’ultimo controllo',fresh:true};
}
