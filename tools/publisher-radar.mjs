import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateRadar, validateRadarTransition } from '../src/radar.js';

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/;
const DATEFILE = /^\d{8}T\d{4}Z\.json$/;
const slotName = s => s.replace(/[-:]/g, '').slice(0, 13) + 'Z.json';
const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === expected.length && expected.every(k => Object.hasOwn(value, k));
const assert = (ok, msg) => { if (!ok) throw Error(msg); };

export function applyRadarSlot(previous, batch, name, now = Date.now()) {
  validateRadar(previous, now);
  assert(keys(batch, ['schema','slot_at','coverage','outcome','items']) && batch.schema === 1,
    'Unknown intake schema');
  const slot = batch.slot_at;
  assert(typeof slot === 'string' && ISO.test(slot) && Number.isFinite(Date.parse(slot)) &&
    new Date(slot).toISOString().replace('.000Z','Z') === slot && slotName(slot) === name &&
    Date.parse(slot) <= now && Date.parse(slot) >= now - 7 * 86400000, 'Invalid slot');
  assert(['complete','partial'].includes(batch.coverage) &&
    ['news','no_news','incomplete'].includes(batch.outcome) &&
    Array.isArray(batch.items) && batch.items.length <= 8, 'Invalid intake result');
  assert((batch.outcome === 'news') === (batch.items.length > 0) &&
    (batch.outcome !== 'no_news' || batch.coverage === 'complete'), 'Misleading intake result');
  if (previous.last_attempt_at && Date.parse(slot) <= Date.parse(previous.last_attempt_at)) {
    return { result: 'already_processed', feed: previous };
  }
  const supplied = batch.items.map(x => {
    assert(keys(x,['id','title','event_date','category','evidence','summary','why','limits','test','sources']),
      'Unexpected item fields');
    return { ...x, observed_at: slot };
  });
  // Validate all incoming data, even an invalid item with a previously published ID.
  if (supplied.length) validateRadar({schema:1,status:'ok',last_attempt_at:slot,last_success_at:slot,
    new_ids:supplied.map(x=>x.id),items:supplied}, now);
  if (batch.outcome === 'incomplete') return { result: 'incomplete', feed: previous };
  const existing = new Set(previous.items.map(x=>x.id));
  const sources = new Set(previous.items.flatMap(x=>x.sources.map(s=>s.url)));
  const newlyVerified = supplied.filter(x=>{
    const primary = x.sources.filter(s=>s.kind==='primary').map(s=>s.url);
    if (existing.has(x.id) || primary.some(url=>sources.has(url))) return false;
    existing.add(x.id);
    primary.forEach(url=>sources.add(url));
    return true;
  });
  if (!newlyVerified.length && batch.coverage === 'partial')
    return { result: 'partial_without_verified_delta', feed: previous };
  const items = [...newlyVerified, ...previous.items.filter(x=>
    Date.parse(slot)-Date.parse(x.observed_at)<=7*86400000)].slice(0,24);
  const next = { schema:1,status:'ok',last_attempt_at:slot,last_success_at:slot,
    new_ids:newlyVerified.map(x=>x.id),items };
  return { result: newlyVerified.length?'news':'no_news', feed:validateRadarTransition(previous,next,now) };
}

export async function publishRadar(feedPath, intakePath, write = false, now = Date.now()) {
  const prior = JSON.parse(await readFile(feedPath,'utf8'));
  let feed = validateRadar(prior, now);
  const results = [];
  const files=(await readdir(intakePath,{withFileTypes:true})).filter(x=>x.isFile() && DATEFILE.test(x.name))
    .map(x=>x.name).sort().slice(-48);
  for (const name of files) {
    try {
      const bytes=await readFile(join(intakePath,name));
      assert(bytes.length<=65536,'Intake exceeds 64 KiB');
      const out=applyRadarSlot(feed,JSON.parse(bytes.toString('utf8')),name,now);
      feed=out.feed;
      results.push({name,status:out.result});
    } catch { results.push({name,status:'rejected'}); }
  }
  const changed=feed!==prior;
  if (changed && write) await writeFile(feedPath, JSON.stringify(feed,null,2)+'\n');
  return {changed,results,last_success_at:feed.last_success_at};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [feed,intake,mode]=process.argv.slice(2);
  assert(feed&&intake&&(!mode||mode==='--write'),'Usage: publisher-radar.mjs FEED INTAKE [--write]');
  console.log(JSON.stringify(await publishRadar(feed,intake,mode==='--write')));
}
