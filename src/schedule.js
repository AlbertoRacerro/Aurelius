// Resolving the plan for a date: a date override beats a week override, which beats the weekly template.
// An override replaces that day's blocks entirely, so what you see after editing is exactly what applies.

import { addDays, instantOf, isoWeek, parseHM, partsAt, weekday } from './time.js';

export function dayPlan(state, date) {
  if (Object.prototype.hasOwnProperty.call(state.dateOverrides, date)) {
    return { source: 'date', blocks: state.dateOverrides[date] };
  }
  const wk = state.weekOverrides[isoWeek(date)];
  const wd = weekday(date);
  if (wk && Object.prototype.hasOwnProperty.call(wk, wd)) return { source: 'week', blocks: wk[wd] };
  const historical=(state.templateHistory||[]).find(v=>date<v.until&&Object.hasOwn(v.days,wd));
  return { source: 'template', blocks: historical?.days[wd] ?? state.template[wd] ?? [] };
}

/** Concrete occurrences on `date`, sorted, with instants. An end at or before the start runs past midnight. */
export function occurrences(state, date) {
  const tz = state.settings.tz;
  const { source, blocks } = dayPlan(state, date);
  return blocks
    .map((blk) => {
      const s = parseHM(blk.start), e0 = parseHM(blk.end);
      if (s == null || e0 == null) return null;
      const e = e0 <= s ? e0 + 1440 : e0;
      return {
        id: `${date}~${blk.start}~${blk.id}`,
        date, block: blk, act: blk.act, source,
        startMs: instantOf(date, s, tz), endMs: instantOf(date, e, tz),
        startMin: s, endMin: e,
      };
    })
    // A block inside the spring DST gap (e.g. 02:30–03:15 on 28 Mar 2027) resolves to an empty or
    // negative interval: such a block does not exist on that night.
    .filter((o) => o && o.endMs > o.startMs)
    .sort((a, b) => a.startMs - b.startMs);
}

export function occurrencesBetween(state, fromDate, toDate) {
  const out = [];
  for (let d = fromDate; d <= toDate; d = addDays(d, 1)) out.push(...occurrences(state, d));
  return out;
}

/** What should be happening at `now`: the current block (or gap) and the next block. */
export function nowAndNext(state, now) {
  const today = partsAt(now, state.settings.tz).date;
  // Yesterday's blocks may run past midnight.
  const occ = occurrencesBetween(state, addDays(today, -1), addDays(today, 2));
  const current = occ.find((o) => o.startMs <= now && now < o.endMs) || null;
  const next = occ.find((o) => o.startMs >= (current ? current.endMs : now)) || null;
  return { current, next, today };
}

export function findOccurrence(state, occId) {
  const date = occId.split('~')[0];
  return occurrences(state, date).find((o) => o.id === occId) || null;
}

/** Validates and normalizes a list of blocks for one day (from the editor). */
export function validateBlocks(blocks) {
  const errors = [];
  const norm = blocks.map((blk, i) => {
    const s = parseHM(blk.start), e = parseHM(blk.end);
    if (s == null) errors.push(`Riga ${i + 1}: inizio non valido`);
    if (e == null) errors.push(`Riga ${i + 1}: fine non valida`);
    if (s != null && e != null && s === e) errors.push(`Riga ${i + 1}: durata zero`);
    return { ...blk };
  });
  const timed = norm
    .map((blk) => ({ blk, s: parseHM(blk.start), e: parseHM(blk.end) }))
    .filter((x) => x.s != null && x.e != null)
    .map((x) => ({ ...x, e: x.e <= x.s ? x.e + 1440 : x.e }))
    .sort((a, b) => a.s - b.s);
  for (let i = 1; i < timed.length; i++) {
    if (timed[i].s < timed[i - 1].e) errors.push(`${timed[i - 1].blk.start}–${timed[i - 1].blk.end} e ${timed[i].blk.start}–${timed[i].blk.end} si sovrappongono`);
  }
  return { errors, blocks: timed.map((x) => x.blk).concat(norm.filter((b) => parseHM(b.start) == null || parseHM(b.end) == null)) };
}

// A permanent edit takes effect tomorrow. Keep only the previous rows of changed weekdays,
// once per cutover date. Explicit date/week overrides still have precedence.
const exactDate=x=>typeof x==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const only=(x,keys)=>object(x)&&Object.keys(x).every(k=>keys.includes(k));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
const weekdayKey=k=>/^[0-6]$/.test(k);
export function validTemplateHistory(history){
 if(history===undefined)return true;
 if(!Array.isArray(history))return false;
 let prev='';
 for(const row of history){
  if(!only(row,['until','days'])||!exactDate(row.until)||row.until<=prev||!object(row.days)||!Object.keys(row.days).length||!Object.entries(row.days).every(([k,bs])=>weekdayKey(k)&&Array.isArray(bs)&&bs.every(b=>object(b)&&typeof b.id==='string'&&typeof b.act==='string'&&typeof b.start==='string'&&typeof b.end==='string')))return false;
  prev=row.until;
 }
 return true;
}
function crossOverlap(a,b){
 return a.some(x=>{
  const start=parseHM(x.start),end=parseHM(x.end);
  return start!=null&&end!=null&&end<start&&b.some(y=>parseHM(y.start)!=null&&parseHM(y.start)<end);
 });
}
function validateTemplateRows(state,blocks){
 const ids=new Set(),known=new Set(state.activities.map(a=>a.id));
 assert(Array.isArray(blocks)&&blocks.length<=100,'Modello settimanale non valido');
 for(const b of blocks){
  assert(only(b,['id','start','end','act','note','provisional','source','context','fixed'])&&typeof b.id==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(b.id)&&!ids.has(b.id)&&typeof b.start==='string'&&typeof b.end==='string'&&/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(b.start)&&(/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(b.end)||b.end==='24:00')&&known.has(b.act)&&(b.note===undefined||typeof b.note==='string'&&b.note.length<=300)&&(b.source===undefined||typeof b.source==='string'&&b.source.length<=80)&&(b.provisional===undefined||typeof b.provisional==='boolean')&&(b.fixed===undefined||typeof b.fixed==='boolean')&&(b.context===undefined||b.context===''||b.context==='shopping'),'Blocco del modello non valido');
  ids.add(b.id);
 }
 const checked=validateBlocks(blocks);assert(!checked.errors.length,checked.errors.join('; '));return checked.blocks;
}
export function changeWeeklyTemplate(state,changes,now,{protectFixed=true}={}){
 assert(Number.isSafeInteger(now)&&now>0&&Array.isArray(changes)&&changes.length>0&&changes.length<=7&&validTemplateHistory(state.templateHistory),'Modifica del modello non valida');
 const today=partsAt(now,state.settings.tz).date,from=addDays(today,1);
 const history=structuredClone(state.templateHistory||[]),template=structuredClone(state.template),seen=new Set(),oldDays={};
 assert(!history.length||history.at(-1).until<=from,'Orologio o versione del modello non coerente');
 for(const change of changes){
  assert(only(change,['weekday','expectedBlocks','blocks'])&&Number.isInteger(change.weekday)&&change.weekday>=0&&change.weekday<=6&&!seen.has(change.weekday),'Giorno del modello non valido');seen.add(change.weekday);
  const old=state.template[change.weekday]||[];
  assert(same(old,change.expectedBlocks),'Modello cambiato: rileggi il giorno');
  const blocks=validateTemplateRows(state,change.blocks);
  if(protectFixed)assert(old.filter(b=>b.fixed).every(b=>blocks.some(x=>same(x,b))),'Un blocco fisso del modello non può essere riscritto');
  if(same(old,blocks))continue;
  oldDays[change.weekday]=structuredClone(old);template[change.weekday]=blocks;
 }
 if(!Object.keys(oldDays).length)return null;
 if(history.at(-1)?.until===from){
  for(const [k,v] of Object.entries(oldDays))if(!Object.hasOwn(history.at(-1).days,k))history.at(-1).days[k]=v;
 }else history.push({until:from,days:oldDays});
 assert(validTemplateHistory(history),'Storico del modello non valido');
 const next={...state,template,templateHistory:history};
 // Check the repeating wall-clock pattern, the cutover, and every explicit future override boundary.
 for(let i=0;i<7;i++)assert(!crossOverlap(template[i]||[],template[(i+1)%7]||[]),'Sovrapposizione del modello a cavallo di mezzanotte');
 const dates=new Set([today]);
 for(let i=1;i<=7;i++)dates.add(addDays(today,i));
 function addBoundary(d){if(exactDate(d)&&d>=today){dates.add(d);if(d>today)dates.add(addDays(d,-1));}}
 for(const d of Object.keys(state.dateOverrides||{}))addBoundary(d);
 for(const [key,days] of Object.entries(state.weekOverrides||{})){
  if(!/^[0-9]{4}-W[0-9]{2}$/.test(key)||!object(days))continue;
  const [year,w]=key.split('-W'),first=addDays(year+'-01-04',-weekday(year+'-01-04')+(Number(w)-1)*7);
  if(isoWeek(first)!==key)continue;
  for(const k of Object.keys(days))if(weekdayKey(k))addBoundary(addDays(first,Number(k)));
 }
 for(const d of dates){
  const n=addDays(d,1),a=dayPlan(next,d).blocks,b=dayPlan(next,n).blocks;
  if(same(a,dayPlan(state,d).blocks)&&same(b,dayPlan(state,n).blocks))continue;
  assert(!crossOverlap(a,b),'Sovrapposizione con giornata pianificata a cavallo di mezzanotte');
  const left=occurrences(next,d),right=occurrences(next,n);
  assert(!left.some(x=>right.some(y=>x.endMs>y.startMs&&x.startMs<y.endMs)),'Sovrapposizione tra giornate');
 }
 // A recurring edit cannot invalidate a future occurrence already linked to actual records.
 const linked=new Set([...Object.keys(state.accounts||{}),...(state.entries||[]).flatMap(e=>[e.occ,e.remoteOcc].filter(Boolean))]);
 for(const id of linked){
  if(typeof id!=='string'||!exactDate(id.split('~')[0])||id.split('~')[0]<from)continue;
  const old=findOccurrence(state,id);if(!old)continue;
  const current=findOccurrence(next,id);
  assert(current&&same(current.block,old.block),'Il modello cambierebbe un blocco già registrato');
 }
 state.template=template;state.templateHistory=history;
 return from;
}
