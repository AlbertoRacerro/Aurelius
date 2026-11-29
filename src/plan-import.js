// A personal plan patch is imported locally, not stored in the public GitHub repository.
// Apply it atomically: never overwrite ledger entries, user-edited blocks, or an already-imported plan.
import { dayPlan, validateBlocks, occurrences, occurrencesBetween } from './schedule.js';
import {addDays,partsAt,parseHM,instantOf} from './time.js';
import {validateCampaign,validateObjective,validateCampaignState,replanCampaigns} from './campaign.js';

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const PRIORITIES = new Set(['P0', 'P1', 'P2', 'P3', 'D']);

function assert(ok, message) { if (!ok) throw new Error(message); }

export function applyPlanPatch(current, plan, now=Date.now()) {
  if(plan?.version===2)return applyCampaignPatch(current,plan,now);
  assert(plan && typeof plan === 'object' && !Array.isArray(plan)
    && plan.format === 'aurelius-plan-patch' && plan.version === 1
    && ID.test(plan.id || ''), 'Formato piano non valido');
  const applied = Array.isArray(current.importedPlans) ? current.importedPlans : [];
  if (applied.includes(plan.id)) return { state: current, alreadyApplied: true };
  const backlog = plan.backlog || [];
  const edits = plan.blockEdits || [];
  assert(Array.isArray(backlog) && backlog.length <= 100, 'Elenco attività non valido');
  assert(Array.isArray(edits) && edits.length <= 100, 'Modifiche ai blocchi non valide');
  const next = JSON.parse(JSON.stringify(current));
  const known = new Set(next.activities.map((a) => a.id));
  const seen = new Set();
  for (const t of backlog) {
    assert(t && ID.test(t.id || '') && typeof t.text === 'string'
      && t.text.trim().length > 0 && t.text.length <= 300
      && known.has(t.act) && PRIORITIES.has(t.priority || 'P3')
      && (!t.due || (DATE.test(t.due) && !Number.isNaN(Date.parse(t.due)))),
      'Attività del piano non valida');
    assert(!seen.has(t.id), 'Attività duplicata nel piano');
    seen.add(t.id);
    if (!next.backlog.some((x) => x.id === t.id)&&!(next.wants||[]).some(x=>x.id===t.id)) {
      next.backlog.push({ id: t.id, act: t.act, text: t.text.trim(),
        priority: t.priority || 'P3', due: t.due || '', done: false, at: Date.now() });
    }
  }
  const days = new Map();
  for (const [i, change] of edits.entries()) {
    assert(change && DATE.test(change.date || '') && !Number.isNaN(Date.parse(change.date))
      && change.find && HM.test(change.find.start || '')
      && HM.test(change.find.end || '') && known.has(change.find.act)
      && Array.isArray(change.replace) && change.replace.length > 0 && change.replace.length <= 8,
      'Modifica calendario non valida');
    if (!days.has(change.date)) days.set(change.date, dayPlan(next, change.date).blocks.map((b) => ({ ...b })));
    const blocks = days.get(change.date);
    const hits = blocks.map((b, n) => ({ b, n })).filter(({ b }) =>
      b.start === change.find.start && b.end === change.find.end && b.act === change.find.act);
    assert(hits.length === 1, `Conflitto nel calendario ${change.date}: blocco ${change.find.start}–${change.find.end} non corrisponde. Nessuna modifica applicata.`);
    const replacement = change.replace.map((b, j) => {
      assert(b && HM.test(b.start || '') && HM.test(b.end || '') && known.has(b.act)
        && typeof (b.note || '') === 'string' && (b.note || '').length <= 300,
        'Nuovo blocco non valido');
      return { id: `p${i}_${j}_${plan.id}`.slice(0, 100),
        start: b.start, end: b.end, act: b.act, note: b.note || '',
        provisional: false, source: 'personal-import' };
    });
    blocks.splice(hits[0].n, 1, ...replacement);
  }
  for (const [date, blocks] of days) {
    const res = validateBlocks(blocks);
    assert(res.errors.length === 0, `Conflitto negli orari del ${date}: ${res.errors.join('; ')}`);
    next.dateOverrides[date] = res.blocks;
  }
  next.importedPlans = [...applied, plan.id];
  return { state: next, alreadyApplied: false, backlogAdded: backlog.length,
    daysEdited: days.size };
}

// V2 local import: explicit expected values, future-only calendar edits, no completion or ledger writes.
// Personal plans are data files, not executable scripts. Remote transport is intentionally separate.
const exactDate=x=>typeof x==='string'&&DATE.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const array=(x,max)=>Array.isArray(x)&&x.length<=max;
const only=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function applyCampaignPatch(current,plan,now){
 assert(only(plan,['format','version','id','campaigns','objectives','moves','days'])&&plan.format==='aurelius-plan-patch'&&typeof plan.id==='string'&&ID.test(plan.id),'Formato piano non valido');
 assert(Number.isSafeInteger(now)&&now>0,'Orario non valido');
 const applied=current.importedPlans||[];
 if(applied.includes(plan.id))return {state:current,alreadyApplied:true};
 const cs=plan.campaigns||[],os=plan.objectives||[],moves=plan.moves||[],days=plan.days||[];
 assert(array(cs,20)&&array(os,500)&&array(moves,500)&&array(days,90),'Dimensione piano non valida');
 const next=structuredClone(current),known=new Set(next.activities.map(a=>a.id)),today=partsAt(now,next.settings.tz).date;
 next.campaigns||=[];next.backlog||=[];
 let campaignsAdded=0,backlogAdded=0;
 const seenCampaigns=new Set(),seenTasks=new Set(),seenDays=new Set();
 for(const entry of cs){
  assert(only(entry,['expectedRevision','campaign']),'Operazione campagna non valida');
  const c=validateCampaign(entry.campaign),old=next.campaigns.find(x=>x.id===c.id);
  assert(!seenCampaigns.has(c.id)&&known.has(c.act),'Campagna duplicata o materia sconosciuta');seenCampaigns.add(c.id);
  assert(c.planThrough>=today&&c.planThrough<=addDays(today,90),'Orizzonte campagna non valido');
  assert(old?entry.expectedRevision===old.revision&&c.revision===old.revision+1&&c.act===old.act:entry.expectedRevision===null&&c.revision===1,'Revisione campagna non valida o cambiata');
  if(old)next.campaigns[next.campaigns.indexOf(old)]=c;else{next.campaigns.push(c);campaignsAdded++;}
 }
 for(const raw of os){
  assert(only(raw,['id','act','text','campaignId','stage','criterion','estimatedMinutes','estimateMin','estimateMax','scheduledDate','due','prerequisites','lockedDate']),'Campi obiettivo non consentiti');
  const t=validateObjective(raw);
  assert(!seenTasks.has(t.id)&&!next.backlog.some(x=>x.id===t.id)&&!(next.wants||[]).some(x=>x.id===t.id)&&known.has(t.act),'Obiettivo duplicato o materia sconosciuta');seenTasks.add(t.id);
  assert(t.due>=today&&(!t.scheduledDate||t.scheduledDate>=today),'Obiettivo nel passato');
  const c=next.campaigns.find(x=>x.id===t.campaignId);assert(c&&(!t.scheduledDate||t.scheduledDate<=c.planThrough),'Data oltre orizzonte campagna');
  next.backlog.push({...t,priority:'P1',done:false,at:now});backlogAdded++;
 }
 for(const m of moves){
  assert(only(m,['id','expectedScheduledDate','scheduledDate','lockedDate'])&&typeof m.id==='string'&&ID.test(m.id)&&typeof m.lockedDate==='boolean'&&(m.scheduledDate===null||exactDate(m.scheduledDate)),'Rinvio non valido');
  const t=next.backlog.find(x=>x.id===m.id&&x.campaignId);
  assert(t&&!t.done&&next.taskFocus?.taskId!==t.id&&!seenTasks.has(t.id)&&m.expectedScheduledDate===t.scheduledDate,'Obiettivo già completato, in corso o cambiato');
  const c=next.campaigns.find(x=>x.id===t.campaignId);
  assert((!m.lockedDate||m.scheduledDate)&&(!m.scheduledDate||(m.scheduledDate>=today&&m.scheduledDate<=t.due&&m.scheduledDate<=c.planThrough)),'Data di rinvio non valida');
  seenTasks.add(t.id);t.scheduledDate=m.scheduledDate;t.lockedDate=m.lockedDate;
 }
 for(const change of days){
  assert(only(change,['date','expectedBlocks','replaceProvisional','blocks'])&&exactDate(change.date)&&change.date>=today&&change.date<=addDays(today,90)&&!seenDays.has(change.date)&&array(change.blocks,100)&&(array(change.expectedBlocks,100)||(change.expectedBlocks===null&&change.replaceProvisional===true)),'Modifica giornaliera non valida');
  seenDays.add(change.date);
  const resolved=dayPlan(next,change.date),old=resolved.blocks;
  if(change.expectedBlocks===null){assert(change.date>today&&resolved.source==='template'&&old.every(b=>b.provisional===true&&!b.fixed),'Si possono sostituire senza confronto solo modelli provvisori futuri, non giornate modificate');}
  else assert(same(old,change.expectedBlocks),'Conflitto: giornata cambiata; ricarica il piano');
  const ids=new Set();
  for(const b of change.blocks){
   assert(only(b,['id','start','end','act','note','provisional','source','context','fixed'])&&typeof b.id==='string'&&ID.test(b.id)&&!ids.has(b.id)&&HM.test(b.start||'')&&HM.test(b.end||'')&&known.has(b.act)&&(b.note===undefined||typeof b.note==='string'&&b.note.length<=300)&&(b.source===undefined||typeof b.source==='string'&&b.source.length<=80)&&(b.context===undefined||b.context===''||b.context==='shopping')&&(b.fixed===undefined||typeof b.fixed==='boolean')&&(b.provisional===undefined||typeof b.provisional==='boolean'),'Blocco non valido');
   ids.add(b.id);
   const unchanged=old.some(x=>same(x,b));
   assert(parseHM(b.end)>parseHM(b.start)||unchanged,'Nuovi blocchi a cavallo di mezzanotte non consentiti');
   assert(unchanged||instantOf(change.date,parseHM(b.start),next.settings.tz)>now,'Non si possono aggiungere blocchi nel passato');
  }
  for(const o of occurrences(next,change.date)){
   const recorded=next.accounts?.[o.id]||next.entries.some(e=>e.occ===o.id);
   if(o.block.fixed||o.startMs<=now||recorded)assert(change.blocks.some(b=>same(b,o.block)),'Un blocco fisso, trascorso o in corso non può essere riscritto');
  }
  const normalized=validateBlocks(change.blocks);assert(normalized.errors.length===0,'Sovrapposizione: '+normalized.errors.join('; '));
  next.dateOverrides[change.date]=normalized.blocks;
  const near=occurrencesBetween(next,addDays(change.date,-1),addDays(change.date,1)).sort((a,b)=>a.startMs-b.startMs);
  for(const a of near.filter(o=>o.date===change.date))for(const b of near)if(a!==b)assert(a.endMs<=b.startMs||b.endMs<=a.startMs,'Sovrapposizione con blocco a cavallo di mezzanotte');
 }
 validateCampaignState(next);
 replanCampaigns(next,now);
 next.importedPlans=[...applied,plan.id];
 return {state:next,alreadyApplied:false,campaignsAdded,backlogAdded,daysEdited:seenDays.size};
}
