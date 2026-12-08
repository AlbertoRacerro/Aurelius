// Aurelius UI. State lives in localStorage (store.js); every change goes through commit(), which saves first
// and then repaints. The clock is Date.now() on every paint: intervals only trigger repaints.

import { load, save, exportBackup, importBackup, LEGACY_KEY } from './store.js';
import { SOURCE_ISSUES, STUDY_SUBJECTS } from './model.js';
import { addDays, dur, hm, isoWeek, longDate, parseHM, partsAt, weekStart, GIORNI_BREVI, instantOf, weekday } from './time.js';
import { dayPlan, occurrences, occurrencesBetween, nowAndNext, findOccurrence, validateBlocks, changeWeeklyTemplate } from './schedule.js';
import * as L from './ledger.js';
import * as T from './timer.js';
import * as F from './task-focus.js';
import {campaignProgress,campaignCapacity,planCampaign,replanCampaigns,validateCampaignState} from './campaign.js';
import { actById, weeklyReview, legacyHistory } from './stats.js';
import {estimateReview} from './estimate-review.js';
import { reminderItems } from './reminders.js';
import { applyPlanPatch } from './plan-import.js';
import { remainingWindow, replanRemaining } from './replan.js';
import { applyReaderPreferences, saveReaderPreferences } from './reader.js';
import { renderHomeCycle } from './care-view.js';
import { orderedTasks } from './todos.js';
import { PRIORITIES, normalizeTaskInput, findTask, moveTask, taskImportance, validImportance } from './todos.js';
import { renderTodos } from './todo-view.js';
import { reflectionForDate } from './reflections.js';
import { loadRelationship, saveRelationship, deleteRelationship, GESTURES } from './relationship.js';
import { viewRituals } from './rituals-view.js';
import { renderCareContext } from './care-view.js';
import { SLOTS, normalizePresence } from './care-moments.js';
import * as P from './push.js';
import { validateCatalog, mergeShopping } from './ideas.js';
import { renderIdeas, renderShopping } from './ideas-view.js';
import { loadEdition, romeDate, queueRating, syncFeedback, AUTH_KEY } from './editorial.js';
import { renderEditorial } from './editorial-view.js';
import { CONTENT_BASE, EDITORIAL_FALLBACK_BASE } from './config.js';
import { APP_VERSION } from './config.js';
import { PUSH_API } from './config.js';
import { addNote, applyResult, undoResult, pollIds, personalRequest, PERSONAL_AUTH } from './inbox.js';
import { renderInbox, renderPersonalItems } from './inbox-view.js';
import {loadMicro} from './microlearning.js';
import {renderMicro} from './microlearning-view.js';
import {uploadSnapshot,syncMeta,pausePrivateCopy,rotatePrivateClient} from './private-sync.js';
import {receiveRemotePlan} from './remote-plan.js';
import {undoRemotePlan} from './remote-plan-undo.js';
import {CHAT_KEY,chatUrl,eveningSummary} from './closing.js';
import {loadRadar} from './radar.js';
import {renderRadar} from './radar-view.js';

let defaultIdeas=[];
fetch('./content/ideas.json').then(r=>r.json()).then(data=>{defaultIdeas=validateCatalog(data);if(ui.tab==='idee')render();scheduleSync();}).catch(()=>{});
const ideas=()=>state.ideaCatalog||defaultIdeas;
let editorial=null, editorialDate=null, articleSelection=null, ratingScore=null, editorialRequest=0;
async function refreshEditorial(date=romeDate()) {
 const request=++editorialRequest; editorialDate=date;
 let result=await loadEdition(localStorage,new URL(CONTENT_BASE,location.href),date,fetch,EDITORIAL_FALLBACK_BASE);
 if(!result.edition&&CONTENT_BASE!=='./content/')result=await loadEdition(localStorage,new URL('./content/',location.href),date);
 if(request!==editorialRequest)return;
 editorial=result;
 if(ui.tab==='rituali'&&!/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName||'')&&!document.activeElement?.closest('#article-feedback'))render();
}
async function sendEditorial(skip=false) {
 const id=$('#article-feedback')?.dataset.article;if(!id||ratingScore==null)return;
 try {
 queueRating(localStorage,{article_id:id,score:ratingScore,reasons:skip?[]:[...document.querySelectorAll('[data-reason]:checked')].map(x=>x.dataset.reason),comment:skip?'':$('#rating-comment').value});
 render();await syncFeedback(localStorage,P.apiBase(state));if(ui.tab==='rituali'&&$('#rating-details')?.hidden!==false)render();
 }catch(err){toast(err.message,6000);}
}
const MIN = 60000;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const now = () => Date.now();

applyReaderPreferences(localStorage);
let { state, notice } = load(localStorage);
// First run: persist at once so the adoption of summer data and trackFrom are fixed from now on.
if (!localStorage.getItem('aurelius.v2')) save(localStorage, state);
const ui = { tab: 'ora', sheet: null, planDate: null, statsDate: null, todoFilter: 'open', lastPaint: 0, lastEnded: null, moreOpen: new Set() };

let micro=null, microDate=null, microMode='feed', microRequest=0;
async function refreshMicro(date=romeDate()) {
 const request=++microRequest;microDate=date;
 let result=await loadMicro(localStorage,new URL(CONTENT_BASE,location.href),date);
 if(!result.edition&&CONTENT_BASE!=='./content/')result=await loadMicro(localStorage,new URL('./content/',location.href),date);
 if(request!==microRequest)return;micro=result;if(ui.tab==='microlearning')render();
}
let radarResult=null,radarBusy=false,radarLast=0;
function radarQuiet(t){const m=partsAt(t,tz()).minute,close=parseHM(state.settings.habits?.shutdown?.time);return close!=null&&m>=close||m<7*60;}
function paintRadar(){for(const id of ['radar-home','radar-ritual']){const el=$('#'+id);if(!el)continue;const d=el.querySelector('details');const open=d?d.open:id==='radar-ritual';el.innerHTML=renderRadar(radarResult,now(),open,id==='radar-home'&&radarQuiet(now()));}}
async function refreshRadar(){
 if(radarBusy||document.visibilityState!=='visible'||now()-radarLast<300000)return;
 radarBusy=true;radarLast=now();
 try{radarResult=await loadRadar(localStorage,new URL(CONTENT_BASE,location.href),{now:now()});}
 finally{radarBusy=false;paintRadar();}
}
let snapshotBusy=false,snapshotAgain=false,snapshotTimer=null,privateStatus='';
let remoteBusy=false,remoteLast=0,remoteStatus='',remotePhase='',privateCycle=null,privateAgain=false;
const REMOTE_APPLIED_KEY='aurelius.remote.applied-at.v1';
let remoteAppliedAt=Number(localStorage.getItem(REMOTE_APPLIED_KEY))||state.remotePlanUndo?.appliedAt||0;
function remoteHomeText(){
 if(!navigator.onLine)return 'Offline · ultimo piano disponibile';
 if(remoteBusy)return 'Aggiornamento piano…';
 if(['stale','error','blocked','partial'].includes(remotePhase))return remoteStatus;
 return remoteAppliedAt?'Piano aggiornato · '+new Date(remoteAppliedAt).toLocaleString('it-IT',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'Piano remoto · '+(remoteStatus||'in attesa di controllo');
}
function paintPrivateStatus(){
 const h=$('#remote-home-status');if(h){h.textContent=remoteHomeText();h.dataset.state=remotePhase==='applied'||(remotePhase==='none'&&remoteAppliedAt)?'applied':remotePhase;}
 const p=$('#private-sync-status');if(p)p.textContent=privateStatus;
 const r=$('#remote-plan-status');if(r)r.textContent=remoteStatus;
 for(const el of document.querySelectorAll('[data-act=private-sync-now]')){el.disabled=snapshotBusy||remoteBusy;el.textContent=snapshotBusy?'Sincronizzazione…':'Aggiorna copia privata';el.setAttribute('aria-busy',String(snapshotBusy));}
 for(const el of document.querySelectorAll('[data-act=remote-plan-now]')){el.disabled=remoteBusy||snapshotBusy;el.textContent=remoteBusy?'Controllo piano…':'Controlla piano remoto';el.setAttribute('aria-busy',String(remoteBusy));}
}
async function syncRemotePlan(force=false){
 if(state.settings.remotePlans!==true||state.settings.privateSync===false)return;
 if(document.visibilityState!=='visible')return;
 if(!navigator.onLine){remotePhase='offline';remoteStatus='Offline · ultimo piano disponibile';paintPrivateStatus();return;}
 if(remoteBusy||snapshotBusy||personalBusy)return;
 if(state.taskFocus||state.timer||ui.sheet||/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName||'')){remotePhase='blocked';remoteStatus='Controllo piano dopo attività o modifica in corso';paintPrivateStatus();return;}
 if(!force&&now()-remoteLast<60000)return;
 remoteBusy=true;remoteLast=now();remotePhase='checking';remoteStatus='Aggiornamento del piano…';paintPrivateStatus();
 const originalState=state,epoch=personalEpoch;
 try{
  const r=await receiveRemotePlan(originalState,localStorage,PUSH_API);
  if(epoch!==personalEpoch||state!==originalState){remotePhase='stale';remoteStatus='Piano non applicato: stato locale cambiato';return;}
  if(r.status==='ready'){
   if(!r.unchanged()||ui.sheet||/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName||'')){remotePhase='stale';remoteStatus='Piano non applicato: modifiche locali in corso';return;}
   save(localStorage,r.state);state=r.state;
   if(r.changed){remoteAppliedAt=now();try{localStorage.setItem(REMOTE_APPLIED_KEY,String(remoteAppliedAt));}catch{/* plan already saved */}}
   remotePhase=r.skippedDates.length||!r.changed?'partial':'applied';
   remoteStatus=(r.changed?'Piano applicato · '+r.count+' nuove attività, '+r.edited+' modificate, '+r.days+' giornate':'Piano ricevuto · nessuna modifica utile')+(r.operationsApplied?' · '+r.operationsApplied+' operazioni':'')+(r.skippedDates.length?' · '+r.skippedDates.length+' giornate non più applicabili':'');
   scheduleSnapshot();scheduleSync();render();toast(remotePhase==='partial'?remoteStatus:'Piano personale aggiornato');
  }else{remotePhase=r.status;remoteStatus=({none:'Nessun nuovo piano',stale:'Copia cambiata o piano non più valido', 'not-connected':'Collega archivio e notifiche', 'no-copy':'In attesa della copia privata',disabled:'Aggiornamenti sospesi'})[r.status]||'Piano non verificabile';}
 }catch(e){remotePhase='error';remoteStatus=e.message;}finally{remoteBusy=false;paintPrivateStatus();if(snapshotAgain){snapshotAgain=false;scheduleSnapshot();}}
}
// One foreground cycle. Receive before note processing, replanning, snapshot and reminder writes.
function refreshPrivate(force=false){
 if(document.visibilityState!=='visible')return Promise.resolve();
 if(privateCycle){if(force)privateAgain=true;return privateCycle;}
 privateCycle=Promise.resolve().then(async()=>{
  await syncRemotePlan(force);
  replanIfNeeded();await syncPersonal();syncNow(false);
 }).finally(()=>{privateCycle=null;if(privateAgain){privateAgain=false;refreshPrivate(true);}});
 return privateCycle;
}
function scheduleSnapshot(){clearTimeout(snapshotTimer);snapshotTimer=setTimeout(()=>syncSnapshot(),2500);}
async function syncSnapshot(force=false){
 if(snapshotBusy||remoteBusy){if(!force)snapshotAgain=true;return;}
 if(!localStorage.getItem(PERSONAL_AUTH)||state.settings.privateSync===false)return;
 if(!navigator.onLine){privateStatus='Offline · copia non inviata';paintPrivateStatus();return;}
 snapshotBusy=true;privateStatus='Sincronizzazione…';paintPrivateStatus();const epoch=personalEpoch;
 try{const result=await uploadSnapshot(state,localStorage,PUSH_API,{force});if(epoch!==personalEpoch)return;if(result){privateStatus='Copia privata aggiornata alle '+new Date(result.synced_at).toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'});}}
 catch(e){privateStatus=e.message;}
 finally{snapshotBusy=false;paintPrivateStatus();if(snapshotAgain){snapshotAgain=false;scheduleSnapshot();}}
}
// ---------- persistence ----------

function persist() {
  try { save(localStorage, state); scheduleSnapshot(); } catch (err) { toast(`Salvataggio non riuscito: ${err.message}. Esporta un backup.`); }
}

function commit(fn, { repaint = true, resync = false } = {}) {
  fn(state);
  persist();
  if (resync) scheduleSync();
  if (repaint) render();
}

function toast(msg, ms = 3200) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, ms);
}

// ---------- private note synchronization ----------
let inboxDraft=sessionStorage.getItem('aurelius.inbox.draft')||'', inboxStatus='', personalBusy=false, personalEpoch=0;
function mutatePersonal(fn) {
 // Re-read persisted state before a synchronous merge, including edits from another tab.
 const current=load(localStorage).state, next=fn(current);
 save(localStorage,next);state=next;scheduleSnapshot();return next;
}
function inboxPaint(changed=false) {
 const status=$('#inbox-status');if(status)status.textContent=inboxStatus;
 if((ui.tab==='inbox'||(changed&&['ora','todos','idee'].includes(ui.tab)))&&!ui.sheet&&!/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName||''))render();
}
async function syncPersonal() {
 const token=localStorage.getItem(PERSONAL_AUTH);if(personalBusy||!token||!PUSH_API)return;
 personalBusy=true;let updated=false;const epoch=personalEpoch;inboxStatus='Sincronizzazione…';inboxPaint();
 try {
  const queued=(state.personalInbox?.notes||[]).filter(x=>x.status==='queued').slice(0,5);
  for(const record of queued){
   const response=await personalRequest(PUSH_API,token,'/v1/personal/notes',record.note);
   if(epoch!==personalEpoch)return;
   if(response.received!==true||response.id!==record.note.id)throw Error('Conferma di invio non valida');
   mutatePersonal(s=>{const r=s.personalInbox?.notes.find(x=>x.note.id===record.note.id);if(r&&r.status==='queued'){r.status='sent';delete r.error;}return s;});
  }
  const ids=pollIds(state);
  if(ids.length){
   const response=await personalRequest(PUSH_API,token,'/v1/personal/poll',{ids});
   if(epoch!==personalEpoch)return;
   if(!Array.isArray(response.results)||response.results.length>10||!Array.isArray(response.errors)||response.results.some(x=>!ids.includes(x.note_id))||response.errors.some(id=>!ids.includes(id)))throw Error('Risultati del server non validi');
   for(const result of response.results)mutatePersonal(s=>applyResult(s,result));
   mutatePersonal(s=>{for(const r of s.personalInbox?.notes||[]){if(ids.includes(r.note.id)){r.checkedAt=Date.now();if(response.errors.includes(r.note.id))r.error='Risultato da correggere prima di applicarlo';}}return s;});
   if(response.results.length){updated=true;scheduleSync();}
  }
  const waiting=(state.personalInbox?.notes||[]).filter(x=>x.status==='sent').length, remaining=(state.personalInbox?.notes||[]).filter(x=>x.status==='queued').length;
  inboxStatus=remaining?`${remaining} note da inviare · ${waiting} in attesa`:'Archivio sincronizzato'+(waiting?` · ${waiting} in attesa`:'');
 }catch(e){inboxStatus=e.message;}
 finally{personalBusy=false;inboxPaint(updated);await syncSnapshot();}
}

// ---------- helpers ----------

const A = () => actById(state);
const tz = () => state.settings.tz;
const today = () => partsAt(now(), tz()).date;
const actName = (id) => A()[id]?.name || id || '—';
const actColor = (id) => A()[id]?.color || '#999';
const sw = (id) => `<span class="sw" style="background:${esc(actColor(id))}"></span>`;
const studyActs = () => state.activities.filter((a) => a.study && !a.generic);
const QUICK_IDS = ['atp','poci','bluerev-only','jarvis','pausa-breve','pasto','casa','vita','notizie'];
const quickActs = () => QUICK_IDS.map(id=>A()[id]).filter(Boolean);
const isGeneric = (id) => !!A()[id]?.generic;

function clock(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
}
function until(ms) {
  const m = Math.ceil(ms / MIN);
  return m <= 0 ? 'ora' : dur(m);
}
function timeOf(ms) { return hm(partsAt(ms, tz()).minute); }

function actOptions(selected, { studyFirst = true } = {}) {
  const acts = state.activities.slice().sort((a, b) => (studyFirst ? (b.study - a.study) : 0));
  return acts.map((a) => `<option value="${esc(a.id)}"${a.id === selected ? ' selected' : ''}>${esc(a.name)}</option>`).join('');
}

function recentOccurrences(days = 7) {
  const t = today();
  return occurrencesBetween(state, addDays(t, -days), t);
}

function pendingList() {
  return L.pending(state, recentOccurrences(), now()).sort((a, b) => b.endMs - a.endMs);
}

function lastStudy() {
  const e = state.entries.filter((x) => A()[x.act]?.study && !A()[x.act]?.generic).sort((a, b) => b.at - a.at)[0];
  return e ? e.act : STUDY_SUBJECTS[0];
}

function statusOf(occ) {
  const a = state.accounts[occ.id];
  if (a) return a.status;
  if (occ.endMs > now()) return occ.startMs <= now() ? 'cur' : 'future';
  if (occ.endMs <= (state.settings.trackFrom || 0)) return 'before';
  return L.availableMinutes(state, occ, now()) >= 1 ? 'todo' : 'covered';
}
const STATUS_LABEL = { all: ['✓ fatto', 'ok'], partial: ['◐ in parte', 'part'], other: ['↺ altro', 'part'],
  unknown: ['? non so', 'unk'], todo: ['da registrare', 'todo'], covered: ['✓ timer', 'ok'] };

// ---------- Now ----------

function secondaryHomeTask(x){
  return !x.campaignId&&!A()[x.act]?.study&&A()[x.act]?.kind==='project'&&x.intent!=='must'&&x.priority!=='P0';
}
function homeDailyTasks(){
  const dailyTasks=orderedTasks(state.backlog,'all').filter(x=>!secondaryHomeTask(x)&&(x.done?partsAt(x.completedAt||0,tz()).date===today():x.campaignId?!!x.scheduledDate&&x.scheduledDate<=today():!x.due||x.due<=today()));
  // Explicitly urgent tasks remain first; otherwise foreground today's study without changing stored priority.
  dailyTasks.sort((a,b)=>Number(!!a.done)-Number(!!b.done)||Number(!!A()[b.act]?.study)-Number(!!A()[a.act]?.study)||Number(b.priority==='P0')-Number(a.priority==='P0')||((validImportance(a.importance)||validImportance(b.importance))?taskImportance(b)-taskImportance(a):0)||(a.campaignId&&a.campaignId===b.campaignId?Number(a.planOrder??0)-Number(b.planOrder??0):0));
  return dailyTasks;
}
function hasStudyAdvice(task){
  return !!(task?.campaignId&&A()[task.act]?.study&&typeof task.criterion==='string'&&task.criterion.trim());
}
function studyAdviceParts(criterion){
  const prefix='Consigli: ', separator='\nCompleta quando: ';
  if(criterion.startsWith(prefix)){
    const pos=criterion.indexOf(separator,prefix.length);
    if(pos>prefix.length&&criterion.slice(pos+separator.length).trim())return {advice:criterion.slice(prefix.length,pos).trim(),criterion:criterion.slice(pos+separator.length).trim()};
  }
  return {advice:'',criterion};
}
function studyAdviceButton(taskId=''){
  return `<button class="btn sm" data-act="study-advice" data-id="${esc(taskId)}">Consigli di studio</button>`;
}

function compactHomeRow(x){
  return `<div class="todo-item compact-task${x.done?' is-done':''}" data-todo-id="${esc(x.id)}"><input type="checkbox" data-act="bl-toggle" data-id="${esc(x.id)}"${x.done?' checked':''} aria-label="Completata: ${esc(x.text)}"><button class="task-title grow" data-act="task-detail" data-id="${esc(x.id)}"><span class="todo-text">${esc(x.text)}</span><span class="mut small task-estimate">${Number.isFinite(x.estimatedMinutes)?dur(x.estimatedMinutes)+' stimati':'Stima non definita'}</span></button>${!x.done?`<button class="btn task-play" data-act="tf-start" data-id="${esc(x.id)}" aria-label="Avvia obiettivo: ${esc(x.text)}"${state.timer?' disabled':''}>▶</button>`:''}</div>`;
}
function viewDailyFocus(occs,tasks){
 const planned=L.minutes(L.union(occs.filter(o=>A()[o.act]?.study).map(o=>({s:o.startMs,e:o.endMs}))));
 const study=tasks.filter(x=>A()[x.act]?.study),open=study.filter(x=>!x.done);
 const estimated=open.reduce((n,x)=>n+(Number.isFinite(x.estimatedMinutes)?x.estimatedMinutes:0),0);
 return `<section class="daily-focus" aria-label="Studio oggi"><div><span>Studio in agenda</span><strong>${dur(planned)}</strong></div><div><span>Obiettivi studio</span><strong>${study.length-open.length}/${study.length}</strong></div><div class="daily-estimate">${open.some(x=>Number.isFinite(x.estimatedMinutes))?`Da completare: <b>${dur(estimated)}</b> stimati${open.some(x=>!Number.isFinite(x.estimatedMinutes))?' + attività senza stima':''}`:open.length?'Attività ancora senza stima':'Nessun obiettivo di studio aperto'}</div></section>`;
}
function viewNow() {
  const t = now();
  if(state.taskFocus)return viewTaskFocus(t);
  const { current, next } = nowAndNext(state, t);
  const out = [];
  const dailyThought=reflectionForDate(today()),occs=occurrences(state,today()),dailyTasks=homeDailyTasks();
  const optional=orderedTasks([...(state.wants||[]),...state.backlog.filter(secondaryHomeTask)],'open');
  out.push(`<div class="home-date"><span>Aurelius</span><span>${esc(longDate(today()))} · ${timeOf(t)}</span></div><div class="card soft ritual-preview compact-quote"><div class="row"><span class="quote-mark" aria-hidden="true">“</span><div class="grow"><p class="quote-text">${esc(dailyThought.thought)}</p><p class="mut small quote-source">${esc(dailyThought.source||'Riflessione di oggi')}</p></div><button class="btn sm quote-link" data-act="open-rituals" aria-label="Apri Rituali e attenzioni">›</button></div></div>`);
  out.push(viewDailyFocus(occs,dailyTasks));
  out.push(`<section class="card home-checklist"><div class="compact-heading"><h2>Devo oggi</h2><a href="#todos" class="small">Tutte</a>${dailyTasks.some(hasStudyAdvice)?studyAdviceButton():''}</div><div class="todo-list">${dailyTasks.length?dailyTasks.map(compactHomeRow).join(''):'<p class="small mut">Nessun impegno da fare oggi.</p>'}</div></section>`);
  out.push(`<details class="card home-wants" data-home-wants${ui.homeWants?' open':''}><summary><b>Voglio</b><span class="small mut">${optional.length} facoltativi</span></summary><div>${optional.length?optional.map(compactHomeRow).join(''):'<p class="small mut">Nessun desiderio aperto.</p>'}</div></details>`);
  // What now.
  out.push(`<h2 class="home-section-label">Blocco attuale</h2>`);
  if (current) {
    const total = current.endMs - current.startMs, done = t - current.startMs;
    const note = current.block.note ? `<div class="mut small" style="margin-top:6px">${esc(current.block.note)}</div>` : '';
    const prov = current.block.provisional ? ' <span class="tag warn">provvisorio</span>' : '';
    out.push(`<div class="card now" data-occ="${esc(current.id)}">
      <div class="row">${sw(current.act)}<span class="when">${esc(current.block.start)}–${esc(current.block.end)}${prov}</span></div>
      <div class="what">${esc(actName(current.act))}</div>
      <div class="left">mancano ${until(current.endMs - t)}</div>
      <div class="bar"><i style="width:${Math.min(100, (100 * done) / total).toFixed(1)}%"></i></div>${note}<button class="btn sm" data-act="replan-open" style="margin-top:7px">Modifica il tempo rimanente</button></div>`);
  } else {
    out.push(`<div class="card now"><div class="what" style="font-size:24px">Niente in programma</div>
      <div class="when">${next ? `Prossimo blocco tra ${until(next.startMs - t)}` : 'Nessun blocco nei prossimi giorni'}</div></div>`);
  }
  if (next) {
    const nd = partsAt(next.startMs, tz()).date;
    out.push(`<div class="card soft next">${sw(next.act)}<span class="grow"><b>Dopo:</b> ${esc(actName(next.act))}</span>
      <span class="mut small">${nd !== today() ? GIORNI_BREVI[weekday(nd)] + ' ' : ''}${esc(next.block.start)}–${esc(next.block.end)}</span></div>`);
  }

  // Today.
  if (occs.length) {
    out.push(`<section class="card home-timeline"><h2>Scaletta di oggi</h2><ul class="day">`);
    for (const o of occs) {
      const st = statusOf(o);
      const cls = o === current || o.id === current?.id ? 'cur' : o.endMs <= t ? 'past' : '';
      const lab = STATUS_LABEL[st];
      out.push(`<li class="${cls}"${cls==='cur'?' aria-current="time"':''}><button class="li" data-act="open-occ" data-occ="${esc(o.id)}">
        <span class="timeline-node" aria-hidden="true"></span><span class="grow">${esc(actName(o.act))}</span>${cls==='past'?'':`<span class="t">${esc(o.block.start)}–${esc(o.block.end)}</span>`}</button></li>`);
    }
    out.push(`</ul></section>`);
  }
  out.push(viewTimer(current));
  out.push(viewRecentTaskRuns());
  out.push(renderHomeCycle(today(), loadRelationship(localStorage), esc));
  const waitingNotes=(state.personalInbox?.notes||[]).filter(x=>x.status!=='applied').length;
  out.push(`<a class="card home-inbox" href="#inbox"><span><b>Appunti</b><span class="small mut">${waitingNotes ? `${waitingNotes} da organizzare` : 'Scrivi un pensiero o qualcosa da fare'}</span></span><span aria-hidden="true">↗</span></a>`);



  const closeAt=parseHM(state.settings.habits?.shutdown?.time);
  if(closeAt!=null&&closeAt<1440&&partsAt(t,tz()).minute>=Math.max(0,closeAt-30))out.push('<a class="card home-inbox" href="#chiusura"><span><b>Chiusura della giornata</b><span class="small mut">Riepilogo, domani e stop al lavoro</span></span><span aria-hidden="true">↗</span></a>');
  if(state.settings.remotePlans===true&&localStorage.getItem(PERSONAL_AUTH))out.push(`<p class="small mut remote-home" id="remote-home-status" role="status">${esc(remoteHomeText())}</p>`);


  // Daily presence is confirmed explicitly and expires at midnight.
  out.push(renderCareContext(today(), state.settings.carePresence, state.settings.careDays || [],
    loadRelationship(localStorage), esc));
  const morning=occs.filter(o=>o.act==='routine'&&o.startMin<720);
  if(morning.length&&t>=morning[0].startMs-20*MIN&&t<=morning.at(-1).endMs+60*MIN)out.push(`<div class="card soft morning-routine"><b>Routine mattutina · ${esc(morning[0].block.start)}–${esc(morning.at(-1).block.end)}</b>${morning.map(o=>`<div class="small">${esc(o.block.start)} · ${esc(o.block.note||actName(o.act))}</div>`).join('')}<div class="small">Acqua e luce · Igiene · Vestirsi · Colazione se prevista · Preparare il materiale.</div></div>`);

  // Unsettled focus sessions first, then blocks awaiting accounting.
  for (const s of T.unconfirmedSessions(state)) {
    out.push(`<div class="card alert" data-session="${esc(s.session)}">
      <div class="row">${sw(s.act)}<b class="grow">Focus ${esc(actName(s.act))} · ${dur(s.minutes)}</b><span class="mut small">${timeOf(s.start)}–${timeOf(s.end)}</span></div><p class="small"><a href="#idee">Ti va una pausa? Idee da 10–15 minuti, senza obblighi.</a></p>
      <p class="mut small" style="margin:6px 0 10px">Registrata dal timer. È giusto?</p>
      <div class="btns"><button class="btn pri" data-act="session-ok">Sì, giusto</button>
      <button class="btn" data-act="session-edit">Correggi</button></div></div>`);
  }
  const pend = pendingList();
  const todayPending = pend.filter(o => partsAt(o.endMs, tz()).date === today());
  const olderPending = pend.length - todayPending.length;
  if (todayPending.length) {
    out.push(`<h2>Da registrare oggi (${todayPending.length})</h2>`);
    for (const o of todayPending.slice(0, 3)) out.push(accountCard(o));
  }
  if (olderPending || todayPending.length > 3) {
    out.push(`<div class="card soft small"><p>${olderPending ? `${olderPending} blocchi precedenti da registrare, solo se vuoi. Puoi proseguire da oggi.` : 'Altri blocchi di oggi.'}</p><div class="btns"><button class="btn sm ghost" data-act="pending-all">Vedi tutti (${pend.length})</button>${olderPending ? '<button class="btn sm ghost" data-act="pending-unknown">Lascia i giorni precedenti non registrati</button>' : ''}</div></div>`);
  }

  out.push(`<div class="btns"><button class="btn ghost" data-act="manual">+ Registra altro tempo</button></div>`);
  out.push(`<div id="radar-home">${renderRadar(radarResult,t,!!ui.homeRadar,radarQuiet(t))}</div>`);
  out.push(viewCampaigns(t));
  return out.join('');
}

function accountCard(o) {
  const avail = Math.round(L.availableMinutes(state, o, now())); // label only; the split editor uses whole minutes
  const generic = isGeneric(o.act);
  const d = partsAt(o.startMs, tz()).date;
  const when = d === today() ? '' : `${GIORNI_BREVI[weekday(d)]} ${Number(d.slice(8))} · `;
  const yes = generic
    ? `<div class="mut small" style="margin:8px 0 6px">Sì, tutto (${dur(avail)}) su:</div><div class="chips">${studyActs().filter(a=>['atp','poci'].includes(a.id))
      .map((a) => `<button class="chip" data-act="acc-all" data-subj="${esc(a.id)}">${esc(a.name)}</button>`).join('')}</div>`
    : `<button class="btn pri big" data-act="acc-all" style="margin-top:10px">Sì, tutto · ${dur(avail)}</button>`;
  return `<div class="card alert" data-occ="${esc(o.id)}">
    <div class="row">${sw(o.act)}<b class="grow">${esc(actName(o.act))}</b><span class="mut small">${when}${esc(o.block.start)}–${esc(o.block.end)}</span></div>
    ${yes}
    <div class="chips" style="margin-top:8px">${quickActs().filter(a=>a.id!==o.act&&(!generic||!['atp','poci'].includes(a.id))).map((a) =>
      `<button class="chip" data-act="acc-quick" data-subj="${esc(a.id)}">${esc(a.name)}</button>`).join('')}</div>
    <div class="btns" style="margin-top:8px"><button class="btn" data-act="acc-partial">In parte</button>
    <button class="btn" data-act="acc-other">Altro</button><button class="btn ghost" data-act="acc-unknown">Non so</button></div></div>`;
}


function viewCampaigns(nowMs){
 const active=(state.campaigns||[]).filter(c=>c.active);
 return active.map(c=>{
  const p=campaignProgress(state,c.id);let diagnostic='',capacityView='';
  if(!state.taskFocus&&!state.timer){
   try{
    const capacity=campaignCapacity(state,c,nowMs),available=Object.values(capacity).reduce((a,b)=>a+b,0);
    const open=state.backlog.filter(t=>t.campaignId===c.id&&!t.done),required=open.reduce((n,t)=>n+t.estimatedMinutes,0),scale=Math.max(1,available,required);
    capacityView=`<div class="campaign-capacity"><p class="small mut">Capacità confermata fino al ${esc(longDate(c.planThrough))}</p><div class="row small"><span class="grow">Tempo pianificato disponibile</span><b>${dur(available)}</b></div><div class="bar"><i style="width:${100*available/scale}%"></i></div>${open.length?`<div class="row small"><span class="grow">Stima obiettivi aperti</span><b>${dur(required)}</b></div><div class="bar"><i style="width:${100*required/scale}%"></i></div><p class="small ${available<required?'err':'mut'}">${available<required?'Deficit stimato: '+dur(required-available):'Margine teorico: '+dur(available-required)}. Non sono ore già svolte; stime da rivedere dopo progressi parziali.</p>`:p.total?'<p class="small">Nessun obiettivo aperto.</p>':'<p class="small mut">Definisci prima gli obiettivi per stimare il lavoro residuo.</p>'}</div>`;
    if(c.autoPlan){const r=planCampaign(state,c.id,nowMs,capacity);if(r.unplanned.length)diagnostic=`<p class="small">Da ripianificare: ${r.unplanned.length} segnalazioni di capacità o dipendenze. ${dur(r.unplanned.reduce((n,x)=>n+x.minutes,0))} stimati coinvolti. <a href="#todos">Vedi gli obiettivi</a></p>`;}
   }catch(err){diagnostic=`<p class="small">Piano non verificabile: ${esc(err.message)}</p>`;}
  }
  return `<details class="card campaign-home" data-home-campaign="${esc(c.id)}"${ui.campaignOpen?.has(c.id)?' open':''}><summary>${esc(c.title)} · ${p.done}/${p.total}</summary>
    <p class="small">Obiettivi completati: <b>${p.done}/${p.total}</b> · Prima passata: ${p.covered}/${p.coverage}. Non è un voto di preparazione.</p>
    <ul class="small">${c.milestones.slice().sort((a,b)=>a.date.localeCompare(b.date)).map(m=>`<li>${esc(m.label)} · ${esc(longDate(m.date))}</li>`).join('')}</ul>
    ${capacityView}${diagnostic}${p.unplanned?`<p class="small">${p.unplanned} obiettivi senza giornata assegnata.</p>`:''}
    ${c.autoPlan?`<button class="btn sm" data-act="campaign-replan">Ripianifica adesso</button>`:''}</details>`;
 }).join('');
}
let lastCampaignDay='';
function replanIfNeeded(force=false){
 const d=today();if(!force&&d===lastCampaignDay)return;
 if(state.taskFocus||state.timer||remoteBusy)return;
 lastCampaignDay=d;
 if(!(state.campaigns||[]).some(c=>c.active&&c.autoPlan))return;
 try{const next=load(localStorage).state;if(replanCampaigns(next,now())){save(localStorage,next);state=next;scheduleSnapshot();scheduleSync();}}catch(err){toast('Piano conservato: '+err.message,6000);}
}
function viewTaskFocus(t){
 const f=state.taskFocus, task=findTask(state,f.taskId), stale=F.stale(f,t,tz());
 const c=F.clocks(f,stale?f.phaseAt:t), label=f.phase==='focus'?'Focus':f.phase==='break'?'Pausa Pomodoro':'In pausa';
 const nextPhase=f.phase==='paused'?f.resumePhase:f.phase==='focus'?'break':'focus';
 return `<section class="task-focus card" aria-label="Timer obiettivo">
  <p class="small">${esc(actName(f.act))}</p><h1>${esc(task?.text||'Obiettivo non più presente')}</h1>
  <div class="task-focus-clock" id="tf-clock">${clock(c.leftMs)}</div><p id="tf-phase">${esc(stale?'Da recuperare':label)}</p>
  <p>Tempo dell'obiettivo (pause brevi incluse): <b id="tf-total">${clock(c.elapsedMs)}</b></p>
  <p class="small">Focus misurato: <span id="tf-net">${clock(c.focusMs)}</span> · da confermare, non ore di studio certe.</p>
  ${Number.isFinite(task?.estimatedMinutes)?`<p class="small">Stima: ${dur(task.estimatedMinutes)}${Number.isFinite(task.estimateMin)&&Number.isFinite(task.estimateMax)?` (range ${dur(task.estimateMin)}–${dur(task.estimateMax)})`:''}</p>`:''}
  ${task?.criterion?`<p class="small">Completa quando: ${esc(studyAdviceParts(task.criterion).criterion)}</p>`:''}
   ${hasStudyAdvice(task)?studyAdviceButton(task.id):''}
  ${stale?`<p>Il timer è rimasto aperto oltre il limite di sicurezza. L’ultima fase non verrà attribuita automaticamente.</p>
   <label>Fine fase (ora Europe/Rome)<input type="date" id="tf-recover-date" value="${esc(partsAt(f.phaseAt,tz()).date)}"><input type="time" id="tf-recover-time" value="${esc(timeOf(f.phaseAt))}"></label>
   <div class="btns"><button class="btn" data-act="tf-recover">Salva e interrompi</button><button class="btn" data-act="tf-recover-start">Escludi ultima fase</button></div>`:
  `<div class="btns"><button class="btn" data-act="tf-phase" data-phase="${nextPhase}">${f.phase==='paused'?'Riprendi':f.phase==='focus'?'Pausa Pomodoro':'Riprendi focus'}</button>
   ${f.phase==='paused'?'':'<button class="btn" data-act="tf-phase" data-phase="paused">Pausa lunga</button>'}</div>
   <div class="btns"><button class="btn pri" data-act="tf-finish" data-complete="1">Completa obiettivo</button><button class="btn" data-act="tf-finish">Interrompi, continua dopo</button></div>`}
  <button class="btn ghost" data-act="tf-discard">Annulla timer</button></section>`;
}
function viewRecentTaskRuns(){
 const runs=(state.taskRuns||[]).filter(r=>!r.credited&&r.focusMs>=60000).slice(-3).reverse();
 return runs.map(r=>{
  const task=findTask(state,r.taskId);
  return `<div class="card soft" data-run="${esc(r.id)}"><b>${esc(task?.text||actName(r.act))}</b><p class="small">Tempo misurato ${dur(r.elapsedMs/MIN)} · focus ${dur(r.focusMs/MIN)} · ${r.completed?'completato':'da riprendere'}. Conferma solo il tempo realmente dedicato.</p>
   <label class="small">Minuti effettivi<input type="number" min="0" max="${Math.floor(r.focusMs/MIN)}" step="1" value="${Math.floor(r.focusMs/MIN)}" data-tf-credit></label>
   <div class="btns"><button class="btn" data-act="tf-credit">Registra minuti</button><button class="btn ghost" data-act="tf-skip-credit">Non registrare ore</button></div></div>`;
 }).join('');
}
let taskWakeLock=null,taskWakePending=false,taskAlarmKey='',taskRecoveryShown=false;
async function syncTaskWakeLock(){
 const active=state.taskFocus&&state.taskFocus.phase!=='paused'&&ui.tab==='ora'&&!F.stale(state.taskFocus,now(),tz())&&document.visibilityState==='visible';
 if(!active){if(taskWakeLock){const old=taskWakeLock;taskWakeLock=null;try{await old.release();}catch{}}return;}
 if(taskWakeLock||taskWakePending||!navigator.wakeLock)return;
 taskWakePending=true;
 try{const lock=await navigator.wakeLock.request('screen');
  if(!state.taskFocus||state.taskFocus.phase==='paused'||ui.tab!=='ora'||document.visibilityState!=='visible'){await lock.release();return;}
  taskWakeLock=lock;lock.addEventListener('release',()=>{if(taskWakeLock===lock)taskWakeLock=null;});
 }catch{/* OS may deny wake lock; timer uses timestamps anyway */}finally{taskWakePending=false;}
}
function taskMutation(fn){
 try{const next=load(localStorage).state;fn(next);save(localStorage,next);state=next;scheduleSnapshot();scheduleSync();render();return true;}catch(err){toast(err.message,6000);return false;}
}
function updateTaskClock(t){
 const f=state.taskFocus;if(!f)return;
 const stale=F.stale(f,t,tz());
 if(stale){if(!taskRecoveryShown){taskRecoveryShown=true;render();}return;}
 taskRecoveryShown=false;
 const c=F.clocks(f,t);
 for(const [id,value] of [['tf-clock',c.leftMs],['tf-total',c.elapsedMs],['tf-net',c.focusMs]]){const el=$('#'+id);if(el)el.textContent=clock(value);}
 const key=f.id+':'+f.phase+':'+f.phaseAt;
 if(f.phase!=='paused'&&c.leftMs<=0&&taskAlarmKey!==key){taskAlarmKey=key;chime();toast(f.phase==='focus'?'Pomodoro concluso: puoi fare una pausa':'Pausa conclusa: riprendi quando vuoi');}
}

function viewTimer(current) {
  const t = state.timer;
  const nowMs = now();
  if (t) {
    const running = t.since != null;
    const left = t.plannedMin * MIN - T.elapsedMs(t, nowMs);
    return `<h2>Focus</h2><div class="card timer${running ? '' : ' paused'}">
      <div class="row">${sw(t.act)}<b class="grow">${esc(actName(t.act))}</b><span class="mut small">${t.plannedMin}' · dalle ${timeOf(t.startedAt)}</span></div>
      <div class="clock" id="tclock">${clock(left)}</div>
      <div class="btns">${running ? '<button class="btn" data-act="t-pause">Pausa</button>' : '<button class="btn pri" data-act="t-resume">Riprendi</button>'}
      <button class="btn" data-act="t-stop">Stop e registra</button><button class="btn ghost bad" data-act="t-cancel">Annulla</button></div></div>`;
  }
  const subj = ui.timerAct || (current && A()[current.act]?.study && !isGeneric(current.act) ? current.act : lastStudy());
  const mins = ui.timerMin || state.settings.focusMinutes;
  return `<h2>Focus</h2><div class="card">
    <div class="chips">${studyActs().map((a) => `<button class="chip${a.id === subj ? ' on' : ''}" data-act="t-subj" data-subj="${esc(a.id)}">${esc(a.name)}</button>`).join('')}</div>
    <div class="chips" style="margin-top:8px">${state.settings.focusChoices.map((m) => `<button class="chip${m === mins ? ' on' : ''}" data-act="t-min" data-min="${m}">${m}'</button>`).join('')}</div>
    <button class="btn pri big" style="margin-top:12px" data-act="t-start" data-subj="${esc(subj)}" data-min="${mins}">▶ Avvia ${esc(actName(subj))} · ${mins}'</button></div>`;
}

// ---------- Plan ----------

function viewPlan() {
  const d = ui.planDate || today();
  const ws = weekStart(d);
  const out = [];
  out.push(`<div class="row"><h1 class="grow" style="margin:0">Settimana ${esc(isoWeek(d).slice(6))} · ${Number(ws.slice(8))}/${Number(ws.slice(5, 7))}</h1>
    <button class="btn sm" data-act="plan-week" data-d="-7">‹</button><button class="btn sm" data-act="plan-today">Oggi</button><button class="btn sm" data-act="plan-week" data-d="7">›</button></div>`);
  out.push(`<div class="week">`);
  for (let i = 0; i < 7; i++) {
    const di = addDays(ws, i);
    const src = dayPlan(state, di).source;
    out.push(`<button class="${di === d ? 'on' : ''}${di === today() ? ' today' : ''}" data-act="plan-day" data-date="${di}">${GIORNI_BREVI[i]}<b>${Number(di.slice(8))}</b><i class="${src !== 'template' ? 'ov' : ''}"></i></button>`);
  }
  out.push(`</div>`);
  const { source } = dayPlan(state, d);
  const srcLabel = { template: 'Modello settimanale', week: 'Modificato solo questa settimana', date: 'Modificato solo questa data' }[source];
  out.push(`<div class="row" style="margin-bottom:8px"><b class="grow">${esc(longDate(d))}</b><span class="tag${source !== 'template' ? ' warn' : ''}">${srcLabel}</span></div>`);
  const occs = occurrences(state, d);
  if (!occs.length) out.push(`<div class="card soft mut">Nessun blocco.</div>`);
  else {
    out.push(`<ul class="day card">`);
    for (const o of occs) {
      out.push(`<li><span class="t">${esc(o.block.start)}–${esc(o.block.end)}</span>${sw(o.act)}<span class="grow">${esc(actName(o.act))}
        ${o.block.provisional ? '<span class="tag warn">provv.</span>' : ''}${o.block.note ? `<div class="mut small">${esc(o.block.note)}</div>` : ''}
        ${o.act === 'routine' ? `<details class="mut small"><summary>Cosa fare (${esc(o.block.start.replace(/^0/,''))}–${esc(o.block.end.replace(/^0/,''))})</summary>Acqua e luce · Igiene · Vestirsi · Colazione se prevista · Preparare il materiale per lo studio o le lezioni.</details>` : ''}</span></li>`);
    }
    out.push(`</ul>`);
  }
  out.push(`<div class="btns"><button class="btn pri" data-act="edit-day" data-date="${d}">Modifica</button>
    ${source !== 'template' ? `<button class="btn" data-act="reset-day" data-date="${d}">Torna al modello</button>` : ''}</div>`);
  const open = SOURCE_ISSUES.filter((x) => !state.issuesResolved[x.id]);
  if (open.length) {
    out.push(`<h2>Da chiarire nel piano (${open.length})</h2>`);
    out.push(`<p class="mut small" style="margin-top:0">Il piano iniziale viene dalle affermazioni del semestre, che indicano la griglia come provvisoria. Questi punti non sono stati decisi al posto tuo.</p>`);
    for (const x of open) {
      out.push(`<div class="card soft small"><div>${esc(x.text)}</div><div class="btns" style="margin-top:8px"><button class="btn sm" data-act="issue-ok" data-id="${esc(x.id)}">Risolto</button></div></div>`);
    }
  }
  return out.join('');
}

// ---------- Stats ----------

function viewStats() {
  const d = ui.statsDate || today();
  const r = weeklyReview(state, d, now());
  const ws = weekStart(d);
  const h = (m) => (m / 60).toFixed(1).replace('.', ',') + ' h';
  const out = [];
  out.push(`<div class="row"><h1 class="grow" style="margin:0">Settimana ${Number(ws.slice(8))}/${Number(ws.slice(5, 7))}–${Number(addDays(ws, 6).slice(8))}/${Number(addDays(ws, 6).slice(5, 7))}</h1>
    <button class="btn sm" data-act="stats-week" data-d="-7">‹</button><button class="btn sm" data-act="stats-week" data-d="7">›</button></div>`);
  const tg = r.target;
  const max = Math.max(tg.stretch * 1.1, tg.hours);
  const pct = (x) => `${Math.min(100, (100 * x) / max).toFixed(1)}%`;
  out.push(`<div class="card"><div class="row"><b class="grow">Studio attivo ${h(r.actualStudy)}</b><span class="tag">${esc(r.weekComplete?tg.level:'settimana in corso')}</span></div>
    <div class="target"><i style="width:${pct(tg.hours)}"></i>
    <u style="left:${pct(tg.floor)}"><span>${tg.floor}h</span></u><u style="left:${pct(tg.targetMin)}"><span>${tg.targetMin}–${tg.targetMax}h</span></u><u style="left:${pct(tg.stretch)}"><span>${tg.stretch}h</span></u></div>
    <div class="mut small">Lezioni escluse. Piano dell’intera settimana: ${h(r.plannedStudy)}. Riferimenti configurabili.${r.pendingStudy?` Misurati ma non ancora confermati: ${dur(r.pendingStudy)}.`:''}</div></div>`);
  out.push(`<div class="kpis">
    <div class="kpi"><b>${h(r.actualStudy)}</b><span>studio registrato</span></div>
    <div class="kpi"><b>${h(r.plannedStudy)}</b><span>studio pianificato</span></div>
    <div class="kpi"><b>${h(r.breaks)}</b><span>pause</span></div>
    <div class="kpi"><b>${h(r.unaccounted)}</b><span>non registrato (non “perso”)</span></div>
    <div class="kpi"><b>${r.gymSessions}/${r.gymTarget}</b><span>palestra</span></div>
    <div class="kpi"><b>${r.pendingCount}</b><span>blocchi da registrare</span></div></div>`);

  // Daily study bars by subject.
  const days = [...Array(7)].map((_, i) => addDays(ws, i));
  const top = Math.max(60, ...days.map((x) => r.daily[x]?.study || 0));
  out.push(`<h2>Studio per giorno</h2><div class="card"><div class="days">${days.map((x) => {
    const by = r.daily[x]?.byAct || {};
    return `<div class="col">${Object.entries(by).filter(([id]) => A()[id]?.study).map(([id, m]) =>
      `<i style="height:${((100 * m) / top).toFixed(1)}%;background:${esc(actColor(id))}" title="${esc(actName(id))} ${dur(m)}"></i>`).join('')}</div>`;
  }).join('')}</div><div class="dlab">${days.map((x, i) => `<span>${GIORNI_BREVI[i]}<br>${r.daily[x]?.study ? dur(r.daily[x].study) : ''}</span>`).join('')}</div></div>`);

  // Subjects.
  const ids = [...new Set([...Object.keys(r.plannedBy), ...Object.keys(r.actualBy)])]
    .sort((a, b) => (A()[b]?.study - A()[a]?.study) || ((r.actualBy[b] || 0) - (r.actualBy[a] || 0)));
  out.push(`<h2>Per attività</h2><div class="card"><table class="t"><tr><th>Attività</th><th>Fatto</th><th>Piano</th></tr>${ids.map((id) =>
    `<tr><td>${sw(id)} ${esc(actName(id))}</td><td>${r.actualBy[id] ? dur(r.actualBy[id]) : '–'}</td><td class="mut">${r.plannedBy[id] ? dur(r.plannedBy[id]) : '–'}</td></tr>`).join('')}</table>
    <div class="mut small" style="margin-top:6px">“Studio (materia da scegliere)” nel piano diventa la materia indicata quando confermi.</div></div>`);

  // Review.
  const lines = [];
  lines.push(`Studio confermato ${h(r.actualStudy)} (${r.weekComplete?tg.level:'settimana in corso'}; minimo ${tg.floor} h, target ${tg.targetMin}–${tg.targetMax} h).`);
  if(r.pendingStudy)lines.push(`${dur(r.pendingStudy)} misurati dal timer ma ancora da confermare: esclusi dallo studio confermato.`);
  if (r.subjects.length) lines.push(`Per materia: ${r.subjects.map((s) => `${s.name} ${dur(s.minutes)}`).join(', ')}.`);
  if (r.behind.length) lines.push(`Sotto il piano: ${r.behind.map((s) => `${s.name} ${dur(s.actual)}/${dur(s.planned)}`).join(', ')}.`);
  lines.push(`Palestra ${r.gymSessions}/${r.gymTarget}. Non registrato ${h(r.unaccounted)}${r.pendingCount ? `, ${r.pendingCount} blocchi ancora da registrare` : ''}.`);
  if (r.backlogOpen.length) lines.push(`Backlog aperto: ${r.backlogOpen.length}.`);
  out.push(`<h2>Review della settimana</h2><div class="card small">${lines.map((x) => `<p style="margin:0 0 6px">${esc(x)}</p>`).join('')}</div>`);

  const estimates=estimateReview(state,ws,addDays(ws,6),now());
  out.push(`<details class="card soft small"><summary>Durate osservate e stime</summary><p class="mut">Facoltativo. Confronto fra stima iniziale e tempo misurato nei timer di obiettivi completati, pause brevi incluse. Non misura la padronanza e non cambia automaticamente il piano.</p>${estimates.length?estimates.map(x=>`<p>${esc((state.campaigns||[]).find(c=>c.id===x.campaignId)?.title||x.campaignId)} · ${esc(({coverage:'prima passata',recall:'ripasso',application:'applicazione','exam-ready':'preparazione esame'})[x.stage]||x.stage)}: ${x.count} obiettivi${x.medianRatio===null?' · dati ancora insufficienti':` · rapporto mediano ${x.medianRatio.toFixed(2)}× rispetto alla stima, intervallo osservato ${x.minRatio.toFixed(2)}–${x.maxRatio.toFixed(2)}×`}</p>`).join(''):'<p>Nessun confronto affidabile per questa settimana.</p>'}</details>`);

  // Task management now has its own prominent navigation tab.
  out.push(`<div class="card soft small"><b>Da fare:</b> ${state.backlog.filter((x) => !x.done).length} attività aperte.
    <button class="btn sm" data-act="goto-todos">Apri la checklist</button></div>`);

  // History.
  const from = instantOf(ws, 0, tz()), to = instantOf(addDays(ws, 7), 0, tz());
  const es = state.entries.filter((x) => x.end > from && x.start < to).sort((a, b) => b.start - a.start);
  out.push(`<h2>Registro (${es.length})</h2><div class="card">${es.length ? '' : '<div class="mut small">Niente registrato in questa settimana.</div>'}<ul class="day">${es.slice(0, 80).map((x) => {
    const dd = partsAt(x.start, tz()).date;
    return `<li><span class="t">${GIORNI_BREVI[weekday(dd)]} ${x.approx?'≈ ':''}${timeOf(x.start)}–${timeOf(x.end)}</span>${sw(x.act)}<span class="grow">${esc(actName(x.act))}
      <span class="mut small">${{ confirm: 'confermato', split: 'diviso', timer: 'timer', manual: 'manuale' }[x.src] || ''}${x.unconfirmed ? ' · da confermare' : ''}</span></span>
      <button class="x" data-act="entry-del" data-id="${esc(x.id)}" aria-label="Elimina">×</button></li>`;
  }).join('')}</ul><button class="btn sm" data-act="manual" style="margin-top:6px">+ Registra tempo</button></div>`);

  const lh = legacyHistory(state);
  if (lh.rows.length) {
    out.push(`<h2>Estate 2026</h2><div class="card small">${lh.rows.length} giorni registrati, ${lh.total.toFixed(1).replace('.', ',')} h in totale${lh.sessions ? `, ${lh.sessions} sessioni timer` : ''}.
      <span class="mut">Conservati intatti; la vecchia app resta su <a href="legacy/estate-2026.html">legacy/estate-2026.html</a>.</span></div>`);
  }
  return out.join('');
}

// ---------- Evening ----------
function viewClosing(){
 const summary=eveningSummary(state,now());let link='';try{link=chatUrl(localStorage.getItem(CHAT_KEY)||'');}catch{}
 return `<h1>Chiusura della giornata</h1><p class="mut small">Cinque minuti per chiudere. Non serve completare un diario o recuperare arretrati.</p><div class="card soft"><b>Studio registrato: ${dur(summary.minutes)}</b><p class="small">${summary.completed.length} obiettivi di campagna completati oggi · Non è una misura della padronanza.</p></div><div class="card"><label for="closing-text">Riepilogo e traccia per la chat</label><textarea id="closing-text" rows="12" readonly>${esc(summary.text)}</textarea><div class="btns"><button class="btn" data-act="closing-copy">Copia riepilogo</button>${link?`<a class="btn pri" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Apri la chat</a>`:'<a class="btn" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Apri ChatGPT e scegli la chat</a>'}</div><p class="small mut">Nessun invio automatico. Puoi usare la voce in ChatGPT. Il collegamento alla tua chat si configura in Altro.</p></div><div class="card soft"><b>Per questa sera basta.</b><p>Parcheggia le idee, prepara ciò che serve domani, poi riposo o lettura senza obiettivi.</p><p class="small mut">Aurelius non blocca le altre app e non modifica la sveglia di iOS.</p><a class="btn sm" href="#ora">Torna a oggi</a></div>`;
}

// ---------- More ----------

function moreSection(id,label,content){
 return content?`<details class="settings-group card" data-more-section="${esc(id)}"${ui.moreOpen.has(id)?' open':''}><summary>${esc(label)}</summary><div class="settings-body">${content}</div></details>`:'';
}
function viewMore() {
  const s = state.settings;
  const sup = P.support();
  const api = P.apiBase(state);
  const out = [];
  out.push(`<h1>Altro</h1><a class="btn" href="#microlearning">Microlearning</a> <a class="btn" href="#inbox">Appunti e liste</a> <button class="btn" data-act="open-stats">Statistiche</button>`);
  // Notifications.
  let status;
  if (s.push) status = `Attive su questo iPhone dal ${new Date(s.push.at).toLocaleDateString('it-IT')}.${s.push.lastSync ? ` Ultimo aggiornamento promemoria: ${timeOf(s.push.lastSync)}.` : ''}${s.push.error ? ` <span class="err">${esc(s.push.error)}</span>` : ''}`;
  else if (!api) status = 'Server notifiche non ancora configurato: i promemoria funzionano solo con l\'app aperta.';
  else if (sup.ios && !sup.standalone) status = 'Per ricevere notifiche ad app chiusa: Condividi › Aggiungi alla schermata Home, poi apri Aurelius dall\'icona e torna qui.';
  else if (!sup.push || !sup.sw) status = 'Questo browser non supporta le notifiche push web (serve iOS 16.4 o successivo, app aperta dalla Home).';
  else if (sup.permission === 'denied') status = 'Notifiche negate: riattivale in Impostazioni › Notifiche › Aurelius.';
  else status = 'Non attive.';
  out.push(`<h2>Notifiche</h2><div class="card"><div class="small">${status}</div>
    <div class="btns" style="margin-top:10px">${s.push
      ? '<button class="btn" data-act="push-test">Invia prova</button><button class="btn" data-act="push-sync">Aggiorna promemoria</button><button class="btn ghost bad" data-act="push-off">Disattiva</button>'
      : `<button class="btn pri" data-act="push-on"${!api || !sup.push || !sup.sw || (sup.ios && !sup.standalone) ? ' disabled' : ''}>Attiva notifiche</button>`}</div>
    <p class="mut small">Un promemoria alla fine di ogni blocco e alla fine del focus. La consegna dipende da iOS e dalla rete: può arrivare con qualche secondo o minuto di ritardo, e le modalità Full immersion la silenziano se Aurelius non è tra le app consentite.</p>
    <details><summary class="small mut">Impostazioni avanzate</summary>
      <label class="small">Server notifiche<input type="url" id="f-api" value="${esc(s.pushApi)}" placeholder="${esc(api || 'https://…workers.dev')}"></label>
      <label class="small">Codice di registrazione (se richiesto)<input type="text" id="f-enroll" autocomplete="off"></label>
      <label class="small">Canale ntfy di riserva (facoltativo)<input type="text" id="f-ntfy" value="${esc(s.ntfyTopic)}" placeholder="nome-canale-segreto"></label>
      <div class="btns" style="margin-top:8px"><button class="btn sm" data-act="adv-save">Salva</button></div></details></div>`);
  out.push(`<h2>Rituali</h2><div class="card soft">
    <p>Riflessioni quotidiane, cura della relazione e preferenze riservate.</p>
    <button class="btn" data-act="open-rituals">Apri Rituali</button><a class="btn" href="#chiusura">Chiusura serale</a></div>`);
  out.push(`<div class="card"><label class="small">Link della chat personale (solo su questo dispositivo)<input type="url" id="closing-chat-url" value="${esc(localStorage.getItem(CHAT_KEY)||'')}" placeholder="https://chatgpt.com/c/…"></label><button class="btn sm" data-act="closing-chat-save">Salva collegamento</button></div>`);
  // Daily reminders. These preferences are local; only the upcoming messages go to the push worker.
  const h = s.habits;
  out.push(`<h2>Promemoria quotidiani</h2><div class="card">
    <p class="mut small">Notifiche programmate sul dispositivo (richiedono Web Push attivo per arrivare ad app chiusa).</p>
    <label class="opt"><input type="checkbox" id="h-bottle-on"${h.bottle.enabled ? ' checked' : ''}> Borraccia prima delle lezioni (lun–ven)</label>
    <label class="small">Orario<input type="time" id="h-bottle-at" value="${esc(h.bottle.time)}"></label>
    <label class="opt"><input type="checkbox" id="h-water-on"${h.water.enabled ? ' checked' : ''}> Bere acqua ogni 2 ore (tutti i giorni)</label>
    <div class="row">
      <label class="small grow">Dalle<input type="time" id="h-water-from" value="${esc(h.water.from)}"></label>
      <label class="small grow">Alle<input type="time" id="h-water-to" value="${esc(h.water.to)}"></label>
    </div>
    <label class="opt"><input type="checkbox" id="h-shutdown-on"${h.shutdown.enabled ? ' checked' : ''}> Chiusura del lavoro</label>
    <label class="small">Orario<input type="time" id="h-shutdown-at" value="${esc(h.shutdown.time)}"></label>
    <label class="opt"><input type="checkbox" id="h-bedtime-on"${h.bedtime.enabled ? ' checked' : ''}> Prepararsi per dormire (a letto alle 22:30)</label>
    <label class="small">Orario<input type="time" id="h-bedtime-at" value="${esc(h.bedtime.time)}"></label>
    <div class="btns"><button class="btn pri" data-act="habits-save">Salva promemoria</button></div></div>`);
  // Focus.
  out.push(`<h2>Focus</h2><div class="card"><div class="small mut">Durata predefinita</div><div class="chips" style="margin-top:6px">${s.focusChoices.map((m) =>
    `<button class="chip${m === s.focusMinutes ? ' on' : ''}" data-act="focus-default" data-min="${m}">${m}'</button>`).join('')}</div>
    <label class="opt"><input type="checkbox" data-act="sound"${s.sound ? ' checked' : ''}> Suono a fine blocco/focus (app aperta)</label></div>`);
  // Data.
  const lastB = state.lastBackupAt ? new Date(state.lastBackupAt).toLocaleString('it-IT') : 'mai';
  out.push(`<h2>Dati</h2><div class="card"><div class="small">I dati sono salvati sul dispositivo. Le note collegate vengono sincronizzate con l’archivio privato. Ultimo backup: ${esc(lastB)}.</div>
    <div class="btns" style="margin-top:10px"><button class="btn pri" data-act="backup">Esporta backup</button><button class="btn" data-act="restore">Ripristina…</button><button class="btn" data-act="plan-import">Importa piano personale…</button></div>
    <input type="file" id="f-restore" accept=".json,application/json,text/plain" hidden>
    <input type="file" id="f-plan" accept=".json,application/json" hidden>
    <p class="mut small">Il ripristino accetta anche i backup dell'app estiva. Lo storico dell'estate non viene mai cancellato.${localStorage.getItem(LEGACY_KEY) ? ' I dati estivi originali sono ancora intatti.' : ''}</p></div>`);
  out.push(privateControls());
  out.push(`<p class="mut small" style="text-align:center">Aurelius ${APP_VERSION} · <a href="legacy/estate-2026.html">app estate 2026</a></p>`);
  const [heading,notifications,rituals,chat,habits,focus,data,privateInfo,footer]=out;
  return [heading,
    moreSection('notifications','Notifiche',notifications.replace(/^<h2>Notifiche<\/h2>/,'')),
    moreSection('rituals','Rituali e routine',rituals.replace(/^<h2>Rituali<\/h2>/,'')+habits.replace(/^<h2>Promemoria quotidiani<\/h2>/,'')),
    moreSection('focus','Focus',focus.replace(/^<h2>Focus<\/h2>/,'')),
    moreSection('chat','ChatGPT e memoria',chat+(privateInfo||'<p class="small mut">Collega il tuo archivio privato da Appunti e liste.</p><a class="btn" href="#inbox">Apri Appunti</a>')),
    moreSection('data','Dati e privacy',data.replace(/^<h2>Dati<\/h2>/,'')),
    footer].join('');
}

// ---------- Sheets ----------

function openSheet(sheet) { ui.sheet = sheet; renderSheet(); }
function closeSheet() { ui.sheet = null; renderSheet(); }

function renderSheet() {
  const el = $('#sheet');
  const s = ui.sheet;
  if (!s) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  let body = '';
  if (s.type === 'split') body = sheetSplit(s);
  else if (s.type === 'occ') body = sheetOcc(s);
  else if (s.type === 'edit') body = sheetEdit(s);
  else if (s.type === 'manual') body = sheetManual(s);
  else if (s.type === 'session') body = sheetSession(s);
  else if (s.type === 'pending') body = sheetPending();
  else if (s.type === 'backlog') body = sheetBacklog(s);
  else if (s.type === 'care-context') body = sheetCareContext();
  else if (s.type === 'study-advice') body = sheetStudyAdvice(s);
  else if (s.type === 'task-detail') body = sheetTaskDetail(s);
  el.innerHTML = `<div class="panel" role="dialog" aria-modal="true">${body}</div>`;
}

function sheetTaskDetail(s){
 const x=findTask(state,s.taskId);
 if(!x)return '<p>Attività non trovata.</p><button class="btn" data-act="close">Chiudi</button>';
 const want=(state.wants||[]).some(t=>t.id===x.id);
 const parts=typeof x.criterion==='string'?studyAdviceParts(x.criterion):null;
 return `<div class="detail-heading"><h3>${esc(x.text)}</h3><button class="btn sm" data-act="close" aria-label="Chiudi">×</button></div><p class="small mut">${esc(actName(x.act))}${Number.isFinite(x.estimatedMinutes)?' · '+dur(x.estimatedMinutes)+' stimati':''}${x.scheduledDate?' · Piano: '+esc(x.scheduledDate):''}${x.due?' · Entro: '+esc(x.due):''}</p>
 ${parts?.advice?`<h3>Consigli di studio</h3><p>${esc(parts.advice)}</p>`:''}${parts?.criterion?`<p><b>Completa quando:</b> ${esc(parts.criterion)}</p>`:''}
 <div class="btns">${!x.done?`<button class="btn pri" data-act="tf-start" data-id="${esc(x.id)}"${state.timer||state.taskFocus?' disabled':''}>Avvia obiettivo</button>`:''}<button class="btn" data-act="bl-edit" data-id="${esc(x.id)}">Modifica attività</button>${x.campaignId?'':`<button class="btn ghost" data-act="bl-move" data-id="${esc(x.id)}" data-dest="${want?'must':'want'}">Sposta in ${want?'Devo':'Voglio'}</button>`}</div>`;
}
function sheetStudyAdvice(s){
  const tasks=(s.taskId?[findTask(state,s.taskId)]:homeDailyTasks()).filter(hasStudyAdvice);
  return `<h3>Consigli di studio</h3><p class="small mut">Obiettivi e indicazioni per lo studio. Il completamento resta una tua scelta.</p>
    ${tasks.length?tasks.map(task=>{
      const parts=studyAdviceParts(task.criterion);
      return `<section class="card soft"><h3>${esc(task.text)}</h3>${task.done?'<p class="small mut">Completato</p>':''}${parts.advice?`<p><b>Consigli</b> · ${esc(parts.advice)}</p>`:''}<p><b>Completa quando</b> · ${esc(parts.criterion)}</p></section>`;
    }).join(''):'<p class="small mut">Nessun consiglio disponibile per questi obiettivi.</p>'}
    <button class="btn" data-act="close">Chiudi</button>`;
}

function sheetSplit(s) {
  const occ = findOccurrence(state, s.occId);
  if (!occ) return `<p>Blocco non trovato.</p><button class="btn" data-act="close">Chiudi</button>`;
  const planning = s.mode === 'plan';
  const avail = planning ? splitAvailable(s, occ) : Math.floor(L.availableMinutes(state, occ, now()));
  const used = s.rows.reduce((n, r) => n + (Number(r.minutes) || 0), 0);
  const window=planning?remainingWindow(state,occ,Math.min(now(),occ.endMs-1)):null;
  const originalLeft=planning?occ.endMin-window.start-used:avail-used;
  return `<h3>${planning ? 'Come usi il tempo rimanente?' : s.mode === 'other' ? 'Cosa hai fatto?' : 'Quanto hai fatto?'}</h3>
    <div class="mut small">${esc(actName(occ.act))} · ${esc(occ.block.start)}–${esc(occ.block.end)} · ${dur(avail)} disponibili</div>
    <div id="rows">${s.rows.map((r, i) => `<div class="alloc" data-i="${i}"><select data-f="act">${actOptions(r.act)}</select>
      <div class="step"><button data-act="step" data-d="-15" data-i="${i}">−</button><input type="number" inputmode="numeric" min="0" step="${planning?15:5}" max="${avail}" aria-label="Minuti attività ${i+1}" data-f="min" value="${r.minutes}"><button data-act="step" data-d="15" data-i="${i}">+</button></div></div>`).join('')}</div>
    <div class="chips" style="margin:10px 0">${(s.mode==='other'?[...quickActs(),...state.activities.filter(a=>!QUICK_IDS.includes(a.id))]:[...quickActs(),...studyActs().filter(a=>!QUICK_IDS.includes(a.id)),A().altro,A().pausa].filter(Boolean)).map((a) =>
      `<button class="chip" data-act="split-add" data-subj="${esc(a.id)}">+ ${esc(a.name)}</button>`).join('')}</div>
    <div class="small">Restano <span class="remain${used > avail ? ' over' : ''}" id="remain">${dur(originalLeft)}</span> ${planning?'sull’attività originale.':'non registrati (né studio né perso).'}</div>
    ${planning?`<p class="small mut">Cambiamento dalle ${hm(window.start)} · durate in passi di 15 minuti.</p>`:''}
    <div class="err" id="err"></div>
    <div class="btns" style="margin-top:12px"><button class="btn pri" data-act="split-save">${planning?'Aggiorna piano':'Salva'}</button><button class="btn ghost" data-act="close">Annulla</button></div>`;
}

function sheetOcc(s) {
  const occ = findOccurrence(state, s.occId);
  if (!occ) return `<p>Blocco non trovato.</p><button class="btn" data-act="close">Chiudi</button>`;
  const acc = state.accounts[occ.id];
  const mine = state.entries.filter((x) => x.start < occ.endMs && x.end > occ.startMs);
  return `<h3>${esc(actName(occ.act))}</h3><div class="mut small">${esc(longDate(occ.date))} · ${esc(occ.block.start)}–${esc(occ.block.end)}${occ.block.note ? ' · ' + esc(occ.block.note) : ''}</div>
    ${mine.length ? `<ul class="day card" style="margin-top:10px">${mine.map((x) => `<li><span class="t">${x.approx?'≈ ':''}${timeOf(x.start)}–${timeOf(x.end)}</span>${sw(x.act)}<span class="grow">${esc(actName(x.act))}</span><span class="mut small">${dur((x.end - x.start) / MIN)}</span></li>`).join('')}</ul>` : '<p class="mut small">Nessun tempo registrato in questo blocco.</p>'}
    ${acc ? `<p class="small">Registrato come <b>${esc(STATUS_LABEL[acc.status]?.[0] || acc.status)}</b>.</p>` : ''}
    ${!L.accountable(occ, now()) ? `<p class="mut small">Il blocco finisce alle ${esc(occ.block.end)}: potrai registrarlo allora (per altro tempo usa “Registra altro tempo”).</p>` : ''}
    <div class="btns" style="margin-top:10px">${!L.accountable(occ, now()) ? '<button class="btn pri" data-act="replan-open">Modifica il tempo rimanente</button>' : `${acc ? '<button class="btn" data-act="acc-reopen">Annulla registrazione</button>' : ''}
      ${!acc || acc.status !== 'all' ? '<button class="btn pri" data-act="acc-all-sheet">Sì, tutto</button>' : ''}
      <button class="btn" data-act="acc-partial">In parte</button><button class="btn" data-act="acc-other">Altro</button>`}
      <button class="btn ghost" data-act="close">Chiudi</button></div>`;
}

function sheetEdit(s) {
  const wd = weekday(s.date);
  return `<h3>Modifica ${esc(longDate(s.date))}</h3>
    <div class="small mut" style="margin-top:6px">Applica a</div>
    <label class="opt"><input type="radio" name="scope" value="template"${s.scope === 'template' ? ' checked' : ''}> Ogni ${esc(['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'][wd])} (modello, da domani)</label>
    <label class="opt"><input type="radio" name="scope" value="week"${s.scope === 'week' ? ' checked' : ''}> Solo questa settimana</label>
    <label class="opt"><input type="radio" name="scope" value="date"${s.scope === 'date' ? ' checked' : ''}> Solo questa data</label>
    <div id="erows">${s.rows.map((r, i) => `<div class="erow" data-i="${i}">
      <input type="time" data-f="start" value="${esc(r.start)}" aria-label="Inizio"><input type="time" data-f="end" value="${esc(r.end)}" aria-label="Fine">
      <select data-f="act">${actOptions(r.act)}</select><button class="x" data-act="erow-del" data-i="${i}" aria-label="Elimina">×</button>
      <select data-f="context" aria-label="Contesto"><option value="">Nessun contesto</option><option value="shopping"${r.context === 'shopping' ? ' selected' : ''}>Spesa</option></select><input class="note" type="text" data-f="note" value="${esc(r.note || '')}" placeholder="Nota (facoltativa)"></div>`).join('')}</div>
    <div class="btns" style="margin-top:8px"><button class="btn sm" data-act="erow-add">+ Blocco</button></div>
    ${s.scope === 'template' ? `<div class="small mut" style="margin-top:12px">Copia anche su</div><div class="chips" style="margin-top:6px">${GIORNI_BREVI.map((g, i) => i === wd ? '' :
      `<label class="chip"><input type="checkbox" data-copy="${i}"${s.copy?.includes(i) ? ' checked' : ''} style="margin-right:4px">${g}</label>`).join('')}</div>` : ''}
    <div class="err" id="err">${(s.errors || []).map(esc).join('<br>')}</div>
    <div class="btns" style="margin-top:12px"><button class="btn pri" data-act="edit-save">Salva</button><button class="btn ghost" data-act="close">Annulla</button></div>`;
}

function sheetManual(s) {
  return `<h3>Registra tempo</h3><p class="mut small">Per tempo fuori dal piano o da registrare più tardi. Sostituisce eventuali registrazioni precedenti negli stessi minuti.</p>
    <label class="small">Giorno<input type="date" id="m-date" value="${esc(s.date)}"></label>
    <div class="row" style="margin-top:8px"><label class="small grow">Dalle<input type="time" id="m-start" value="${esc(s.start)}"></label><label class="small grow">Alle<input type="time" id="m-end" value="${esc(s.end)}"></label></div>
    <label class="small" style="display:block;margin-top:8px">Attività<select id="m-act">${actOptions(s.act)}</select></label>
    <div class="err" id="err"></div>
    <div class="btns" style="margin-top:12px"><button class="btn pri" data-act="manual-save">Salva</button><button class="btn ghost" data-act="close">Annulla</button></div>`;
}

function sheetSession(s) {
  const ses = T.unconfirmedSessions(state).find((x) => x.session === s.session);
  if (!ses) return `<p>Sessione già confermata.</p><button class="btn" data-act="close">Chiudi</button>`;
  return `<h3>Correggi la sessione</h3><div class="mut small">${timeOf(ses.start)}–${timeOf(ses.end)} · misurati ${dur(ses.minutes)}</div>
    <label class="small" style="display:block;margin-top:10px">Cosa hai studiato<select id="s-act">${actOptions(ses.act)}</select></label>
    <label class="small" style="display:block;margin-top:8px">Minuti effettivi<input type="number" inputmode="numeric" id="s-min" min="1" max="${Math.round(ses.minutes)}" value="${Math.round(ses.minutes)}"></label>
    <div class="btns" style="margin-top:12px"><button class="btn pri" data-act="session-save">Salva</button><button class="btn bad" data-act="session-discard">Scarta sessione</button><button class="btn ghost" data-act="close">Annulla</button></div>`;
}

function sheetPending() {
  const pend = pendingList();
  return `<h3>Da registrare (${pend.length})</h3>${pend.map(accountCard).join('') || '<p class="mut">Tutto registrato.</p>'}
    <div class="btns"><button class="btn ghost" data-act="close">Chiudi</button></div>`;
}

function sheetBacklog(s) {
  const item = s.id ? findTask(state,s.id) : null;
  const want=item?item.intent==='want':ui.todoFilter==='want';
  if (s.id && !item) return `<p>Attività non trovata.</p><button class="btn" data-act="close">Chiudi</button>`;
  const priority = item?.priority || 'P1';
  return `<h3>${item ? 'Modifica attività' : 'Nuova attività'}</h3>
    <label class="small" for="b-text">${want?'Cosa ti piacerebbe fare?':'Cosa devi fare?'}
      <textarea id="b-text" rows="3" maxlength="300" placeholder="Descrivi l'attività">${esc(item?.text || '')}</textarea></label>
    ${want?`<input type="hidden" id="b-priority" value="${esc(priority)}"><input type="hidden" id="b-importance" value="${esc(item?.importance??'')}">`:`<label class="small" for="b-priority">Urgenza
      <select id="b-priority">${PRIORITIES.map((p) =>
        `<option value="${p.id}"${priority === p.id ? ' selected' : ''}>${p.id} · ${p.label}</option>`).join('')}</select></label><label class="small" for="b-importance">Priorità 1–10 (facoltativa)<input id="b-importance" type="number" min="1" max="10" step="0.5" value="${esc(item?.importance??'')}"></label>`}
    <label class="small" for="b-act">Categoria<select id="b-act">${actOptions(item?.act || 'vita', { studyFirst: false })}</select></label>
    ${want?`<input type="hidden" id="b-due" value="${esc(item?.due||'')}">`:`<label class="small" for="b-due">Scadenza (facoltativa)<input type="date" id="b-due" value="${esc(item?.due || '')}"></label>`}
    <div class="btns" style="margin-top:12px">
      <button class="btn pri" data-act="bl-save">${item ? 'Salva modifiche' : 'Aggiungi'}</button>
      ${item ? `<button class="btn bad" data-act="bl-del" data-id="${esc(item.id)}">Elimina</button>` : ''}
      <button class="btn ghost" data-act="close">Annulla</button></div>`;
}

function readSplitRows() {
  return [...document.querySelectorAll('#rows .alloc')].map((row) => ({
    act: row.querySelector('[data-f=act]').value,
    minutes: Math.max(0, Math.round(Number(row.querySelector('[data-f=min]').value) || 0)),
  }));
}

function splitAvailable(s, occ) {
  if(s.mode!=='plan')return Math.floor(L.availableMinutes(state,occ,now()));
  try{return remainingWindow(state,occ,now()).minutes;}catch{return 0;}
}

function updateRemain() {
  const s = ui.sheet;
  const occ = findOccurrence(state, s.occId);
  if (!occ) return;
  s.rows = readSplitRows();
  const avail = splitAvailable(s, occ);
  const used = s.rows.reduce((n, r) => n + r.minutes, 0);
  const el = $('#remain');
  let left=avail-used;
  if(s.mode==='plan'&&now()<occ.endMs)left=occ.endMin-remainingWindow(state,occ,now()).start-used;
  el.textContent = dur(left);
  el.classList.toggle('over', used > avail);
}

function readEditRows() {
  // Sheet re-renders must not lose choices made in the form.
  ui.sheet.scope = document.querySelector('input[name=scope]:checked')?.value || ui.sheet.scope;
  ui.sheet.copy = [...document.querySelectorAll('[data-copy]:checked')].map((x) => Number(x.dataset.copy));
  return [...document.querySelectorAll('#erows .erow')].map((row, i) => {
    const prev = ui.sheet.rows[i] || {};
    return { ...prev, start: row.querySelector('[data-f=start]').value, end: row.querySelector('[data-f=end]').value,
      act: row.querySelector('[data-f=act]').value, context:row.querySelector('[data-f=context]').value, note: row.querySelector('[data-f=note]').value.trim() };
  });
}

// ---------- actions ----------

function occFrom(el) {
  const id = el.closest('[data-occ]')?.dataset.occ || ui.sheet?.occId;
  return id ? findOccurrence(state, id) : null;
}

function startSplit(occ, mode) {
  const avail = Math.floor(L.availableMinutes(state, occ, now()));
  const prev = state.accounts[occ.id]?.allocations;
  const rows = prev?.length ? prev.map((x) => ({ ...x }))
    : mode === 'partial' ? [{ act: isGeneric(occ.act) ? lastStudy() : occ.act, minutes: Math.max(0, Math.round(avail / 2 / 5) * 5) }] : [];
  openSheet({ type: 'split', occId: occ.id, mode, rows });
}

function sheetCareContext() {
  const current = state.settings.carePresence;
  const slots = current?.date === today() && current.together ? current.slots : [];
  return `<h2>Oggi insieme: quando?</h2>
    <p class="mut small">Seleziona quando sarete realmente insieme oggi. Aurelius proporrà un solo piccolo gesto in uno dei momenti selezionati.</p>
    ${SLOTS.map(x => `<label class="opt"><input type="checkbox" data-care-slot="${x.id}"${slots.includes(x.id) ? ' checked' : ''}> ${x.title}</label>`).join('')}
    <div class="btns"><button class="btn pri" data-act="care-save">Salva giornata</button>
      <button class="btn ghost" data-act="close">Annulla</button></div>`;
}

const actions = {
  'study-advice'(el){openSheet({type:'study-advice',taskId:el.dataset.id||''});},
  'task-detail'(el){openSheet({type:'task-detail',taskId:el.dataset.id});},
 'closing-chat-save'(){try{const url=chatUrl($('#closing-chat-url').value);if(url)localStorage.setItem(CHAT_KEY,url);else localStorage.removeItem(CHAT_KEY);toast('Collegamento salvato su questo dispositivo');}catch(e){toast(e.message,5000);}},
 async 'closing-copy'(){const input=$('#closing-text');try{await navigator.clipboard.writeText(input.value);toast('Riepilogo copiato');}catch{input.focus();input.select();toast('Seleziona e copia il riepilogo');}},
 'micro-retry'(){refreshMicro(microDate||romeDate());},
 'micro-save'(el){const c=micro?.edition?.cards.find(x=>x.id===el.dataset.id)||(state.microSaved||[]).find(x=>x.id===el.dataset.id);if(!c)return;commit(s=>{s.microSaved||=[];const i=s.microSaved.findIndex(x=>x.id===c.id);if(i>=0)s.microSaved.splice(i,1);else if(s.microSaved.length<2000)s.microSaved.push({...c,date:el.dataset.date});else toast('Archivio delle preferite pieno: esporta un backup.');},{repaint:false});el.setAttribute('aria-pressed',String(el.getAttribute('aria-pressed')!=='true'));el.textContent=el.getAttribute('aria-pressed')==='true'?'Conservata ✓':'Conserva';},
 'private-sync-now'(){syncSnapshot(true);},
 'remote-plan-now'(){refreshPrivate(true);},
 'remote-plan-toggle'(el){commit(s=>{s.settings.remotePlans=el.checked;},{repaint:false});remoteStatus=el.checked?'Aggiorno la copia privata prima di ricevere il piano':'Aggiornamenti sospesi';const n=$('#remote-plan-status');if(n)n.textContent=remoteStatus;syncSnapshot(true);},
 'remote-plan-undo'(){if(!confirm('Annullare l’ultima modifica remota del piano? Lo storico resta intatto.'))return;if(taskMutation(s=>Object.assign(s,undoRemotePlan(s,now()))))toast('Modifica del piano annullata');},
 async 'private-new-client'(){
  if(snapshotBusy||remoteBusy||personalBusy){toast('Sincronizzazione in corso, riprova');return;}
  if(!confirm('Creare una nuova identità di copia privata? Le copie precedenti restano archiviate. Dovrai riabilitare gli aggiornamenti da chat.'))return;
  const epoch=personalEpoch;remoteBusy=true;
  try{
   try{await pausePrivateCopy(localStorage,PUSH_API,fetch,state.settings.push?.token||'');}catch{if(!confirm('La copia precedente non può essere sospesa da questo dispositivo. Continuare con una nuova identità?'))return;}
   if(epoch!==personalEpoch)return;
   personalEpoch++;rotatePrivateClient(localStorage);commit(s=>{s.settings.remotePlans=false;});
  }finally{remoteBusy=false;scheduleSnapshot();}
 },
 async 'private-sync-toggle'(el){commit(s=>{s.settings.privateSync=el.checked;},{repaint:false});if(el.checked)syncSnapshot(true);else {try{await pausePrivateCopy(localStorage,PUSH_API,fetch,state.settings.push?.token||'');privateStatus='Copia automatica e suggerimenti remoti sospesi; copie già salvate conservate';}catch(e){privateStatus=e.message;}const status=$('#private-sync-status');if(status)status.textContent=privateStatus;}},
 'ai-suggestions-toggle'(el){commit(s=>{s.settings.aiSuggestions=el.checked;},{repaint:false});syncSnapshot(true);},
 'inbox-add'(){try{const text=$('#inbox-text').value;mutatePersonal(s=>addNote(s,text));inboxDraft='';sessionStorage.removeItem('aurelius.inbox.draft');inboxStatus='Nota salvata sul dispositivo';render();syncPersonal();}catch(e){toast(e.message,6000);}},
 'inbox-sync'(){syncPersonal();},
 'inbox-connect'(){try{const token=$('#personal-token').value.trim();if(!/^[A-Za-z0-9_-]{32,128}$/.test(token))throw Error('Codice personale non valido');localStorage.setItem(PERSONAL_AUTH,token);personalEpoch++;render();syncPersonal();}catch(e){toast(e.message);}},
 'inbox-disconnect'(){personalEpoch++;localStorage.removeItem(PERSONAL_AUTH);inboxStatus='Archivio scollegato; note conservate sul dispositivo';render();},
 'inbox-undo'(el){try{let kept=0;mutatePersonal(s=>{const r=undoResult(s,el.dataset.id);kept=r.kept;return r.state;});scheduleSync();render();toast(kept?'Annullato; conservate le voci già modificate':'Aggiunte annullate');}catch(e){toast(e.message);}},
 'inbox-item'(el){try{mutatePersonal(s=>{const item=s.personalInbox?.items.find(x=>x.id===el.dataset.id);if(item)item.done=el.checked;return s;});render();}catch(e){toast(e.message);}},
 'ideas-import'(){$('#ideas-file').click();},
 'shopping-import'(){$('#shopping-file').click();},
 'ideas-toggle'(el){commit(s=>{s.settings.habits.ideas={enabled:el.checked};},{resync:true});},
 'shopping-add'(){try{const list=mergeShopping(state.shopping||[],[{name:$('#shopping-name').value,inHouse:false}]);commit(s=>{s.shopping=list;});}catch(e){toast(e.message);}},
 'shopping-check'(el){commit(s=>{const item=s.shopping.find(x=>x.id===el.dataset.id);if(item)item.inHouse=el.checked;});},
 'idea-ingredients'(el){const idea=ideas().find(x=>x.id===el.dataset.id);if(!idea)return;commit(s=>{s.shopping=mergeShopping(s.shopping||[],idea.materials.map(name=>({name,inHouse:false})));});toast('Ingredienti aggiunti alla lista');},
 'idea-plan'(el){const idea=ideas().find(x=>x.id===el.dataset.id);if(!idea)return;const date=ui.planDate||today();const {blocks}=dayPlan(state,date);openSheet({type:'edit',date,scope:'date',rows:[...blocks.map(b=>({...b})),{id:L.uid('b'),start:'',end:'',act:'vita',note:idea.title}],copy:[]});},
 'open-stats'(){ui.tab='stats';location.hash='stats';render();},
 'editorial-rate'(el){ratingScore=Number(el.dataset.score);$('#rating-details').hidden=false;document.querySelectorAll('[data-act=editorial-rate]').forEach(b=>b.classList.toggle('on',b===el));},
 'editorial-send'(){sendEditorial(false);},
 'editorial-skip'(){sendEditorial(true);},
 async 'editorial-connect'(){const token=$('#editorial-token').value.trim();if(!/^[A-Za-z0-9_-]{32,100}$/.test(token)){toast('Codice non valido (32–100 caratteri)');return;}localStorage.setItem(AUTH_KEY,token);await syncFeedback(localStorage,P.apiBase(state));render();},
  'acc-all'(el) {
    const occ = occFrom(el);
    if (!occ) return;
    const act = el.dataset.subj || occ.act;
    commit((s) => L.confirmAll(s, occ, now(), act));
    toast(`Registrato: ${actName(act)}`);
  },
  'acc-all-sheet'(el) {
    const occ = occFrom(el);
    if (!occ) return;
    if (isGeneric(occ.act)) { startSplit(occ, 'partial'); return; }
    commit((s) => L.confirmAll(s, occ, now()));
    closeSheet();
  },
  'acc-partial'(el) { const o = occFrom(el); if (o) startSplit(o, 'partial'); },
  'acc-other'(el) { const o = occFrom(el); if (o) startSplit(o, 'other'); },
  'acc-quick'(el) {
    const o = occFrom(el), act = el.dataset.subj;
    if (!o || !L.accountable(o, now()) || !QUICK_IDS.includes(act) || !A()[act]) return;
    const minutes = Math.floor(L.availableMinutes(state, o, now()));
    if (minutes < 1) return;
    // Prefill only: no ledger changes until the existing split editor is saved.
    openSheet({ type: 'split', occId: o.id, mode: 'other', rows: [{ act, minutes }] });
  },
  'acc-unknown'(el) {
    const o = occFrom(el);
    if (!o) return;
    commit((s) => L.dismiss(s, o));
    if (ui.sheet?.type === 'pending') renderSheet();
  },
  'acc-reopen'(el) {
    const o = occFrom(el);
    if (!o) return;
    commit((s) => L.reopen(s, o.id));
    renderSheet();
  },
  'open-occ'(el) {
    const occ = findOccurrence(state, el.dataset.occ);
    if (occ) openSheet({ type: 'occ', occId: occ.id });
  },
  'pending-all'() { openSheet({ type: 'pending' }); },
  'pending-unknown'() {
    const pend = pendingList();
    commit((s) => { for (const o of pend.filter(o => partsAt(o.endMs, tz()).date !== today())) L.dismiss(s, o); });
  },
  step(el) {
    updateRemain();
    const i = Number(el.dataset.i);
    const r = ui.sheet.rows[i];
    const max=splitAvailable(ui.sheet,findOccurrence(state,ui.sheet.occId));
    const other=ui.sheet.rows.reduce((n,x,j)=>n+(j===i?0:x.minutes),0);
    r.minutes = Math.max(0, Math.min(ui.sheet.mode==='plan'?max-other:Infinity, r.minutes + Number(el.dataset.d)));
    document.querySelectorAll('#rows .alloc')[i].querySelector('[data-f=min]').value = r.minutes;
    updateRemain();
  },
  'replan-open'(el) {
    const occ=occFrom(el);if(!occ)return;
    try { const w=remainingWindow(state,occ,now());if(!w.minutes)throw Error('Restano meno di 15 minuti.');openSheet({type:'split',occId:occ.id,mode:'plan',expectedBlock:JSON.stringify(occ.block),rows:[]}); } catch(e){toast(e.message);}
  },
  'split-add'(el) {
    updateRemain();
    const s = ui.sheet;
    const occ = findOccurrence(state, s.occId);
    const avail = splitAvailable(s, occ);
    const used = s.rows.reduce((n, r) => n + r.minutes, 0);
    s.rows.push({ act: el.dataset.subj, minutes: Math.max(0, avail - used) });
    renderSheet();
  },
  'split-save'() {
    updateRemain();
    const s = ui.sheet;
    const occ = findOccurrence(state, s.occId);
    try {
      const rows = s.rows.filter((r) => r.minutes > 0);
      if(s.mode==='plan'){
        const latest=load(localStorage).state;
        const next=replanRemaining(latest,s.occId,s.expectedBlock,rows,now(),()=>L.uid('b'));
        save(localStorage,next);state=next;scheduleSnapshot();closeSheet();render();scheduleSync();toast('Piano aggiornato solo per questa data');return;
      }
      const prov = JSON.parse(JSON.stringify(state));
      L.confirmSplit(prov, occ, rows, now(), s.mode === 'other' ? 'other' : 'partial');
      commit((st) => L.confirmSplit(st, occ, rows, now(), s.mode === 'other' ? 'other' : 'partial'));
      closeSheet();
      toast(rows.length ? `Registrato: ${rows.map((r) => `${actName(r.act)} ${dur(r.minutes)}`).join(' + ')}` : 'Registrato: niente (resta non registrato)');
    } catch (err) { $('#err').textContent = err.message; }
  },
  close() { closeSheet(); },

  // objective timer
  'tf-start'(el){unlockAudio();if(ui.sheet?.type==='task-detail')closeSheet();if(taskMutation(s=>F.startTask(s,el.dataset.id,now(),{focusMin:s.settings.focusMinutes||25,breakMin:5}))){ui.tab='ora';if(location.hash!=='#ora')location.hash='ora';else render();}},
  'tf-phase'(el){unlockAudio();taskMutation(s=>F.changePhase(s,el.dataset.phase,now()));},
  'tf-finish'(el){if(taskMutation(s=>F.finishTask(s,now(),{complete:el.dataset.complete==='1'}))){replanIfNeeded(true);render();}},
  'campaign-replan'(){replanIfNeeded(true);render();},
  'tf-recover'(){const d=$('#tf-recover-date').value,m=parseHM($('#tf-recover-time').value);if(!d||m==null){toast('Indica una fine valida');return;}taskMutation(s=>F.finishTask(s,now(),{confirmedEnd:instantOf(d,m,tz())}));},
  'tf-recover-start'(){taskMutation(s=>F.finishTask(s,now(),{confirmedEnd:s.taskFocus.phaseAt}));},
  'tf-discard'(){if(confirm('Annullare il timer senza registrare questa sessione?'))taskMutation(s=>{s.taskFocus=null;});},
  'tf-credit'(el){const box=el.closest('[data-run]'),input=box.querySelector('[data-tf-credit]');if(!input.checkValidity()||input.value===''){toast('Minuti non validi');return;}const n=Number(input.value);taskMutation(s=>F.creditRun(s,box.dataset.run,n,now()));},
  'tf-skip-credit'(el){const id=el.closest('[data-run]').dataset.run;taskMutation(s=>F.creditRun(s,id,0,now()));},

  // timer
  't-subj'(el) { ui.timerAct = el.dataset.subj; render(); },
  't-min'(el) { ui.timerMin = Number(el.dataset.min); render(); },
  't-start'(el) {
    unlockAudio();
    const { current } = nowAndNext(state, now());
    commit((s) => T.start(s, el.dataset.subj, Number(el.dataset.min), now(), current?.id || null), { resync: true });
    ui.timerAct = null;
  },
  't-pause'() { commit((s) => T.pause(s, now()), { resync: true }); },
  't-resume'() { unlockAudio(); commit((s) => T.resume(s, now()), { resync: true }); },
  't-stop'() {
    let made = [];
    commit((s) => { made = T.stop(s, now()); }, { resync: true });
    if (!made.length) toast('Sessione sotto il minuto: non registrata');
  },
  't-cancel'() {
    if (!confirm('Annullare il focus senza registrarlo?')) return;
    commit((s) => { s.timer = null; }, { resync: true });
  },
  'session-ok'(el) { commit((s) => T.settleSession(s, el.closest('[data-session]').dataset.session)); },
  'session-edit'(el) { openSheet({ type: 'session', session: el.closest('[data-session]').dataset.session }); },
  'session-save'() {
    const id = ui.sheet.session;
    const act = $('#s-act').value, min = Number($('#s-min').value);
    commit((s) => { if (min > 0) T.trimSession(s, id, min); T.settleSession(s, id, { act }); });
    closeSheet();
  },
  'session-discard'() { commit((s) => T.settleSession(s, ui.sheet.session, { discard: true })); closeSheet(); },

  // manual
  manual() {
    const t = now();
    const m = partsAt(t, tz()).minute;
    openSheet({ type: 'manual', date: today(), start: hm(Math.max(0, m - 60)), end: hm(m), act: lastStudy() });
  },
  'manual-save'() {
    const date = $('#m-date').value, s = parseHM($('#m-start').value), e = parseHM($('#m-end').value), act = $('#m-act').value;
    if (!date || s == null || e == null) { $('#err').textContent = 'Compila giorno e orari'; return; }
    const start = instantOf(date, s, tz()), end = instantOf(date, e <= s ? e + 1440 : e, tz());
    if (end > now() + MIN) { $('#err').textContent = 'Non si può registrare tempo futuro'; return; }
    commit((st) => L.addManual(st, act, start, end));
    closeSheet();
    toast(`Registrato: ${actName(act)} ${dur((end - start) / MIN)}`);
  },
  'entry-del'(el) {
    if (!confirm('Eliminare questa registrazione?')) return;
    commit((s) => L.removeEntry(s, el.dataset.id));
  },

  // plan
  'plan-day'(el) { ui.planDate = el.dataset.date; render(); },
  'plan-week'(el) { ui.planDate = addDays(ui.planDate || today(), Number(el.dataset.d)); render(); },
  'plan-today'() { ui.planDate = today(); render(); },
  'edit-day'(el) {
    const date = el.dataset.date;
    const { source, blocks } = dayPlan(state, date);
    openSheet({ type: 'edit', date, scope: source, rows: blocks.map((b) => ({ ...b })), copy: [] });
  },
  'erow-add'() {
    const s = ui.sheet;
    s.rows = readEditRows();
    const last = s.rows[s.rows.length - 1];
    const st = last ? last.end : '09:00';
    const sm = parseHM(st) ?? 540;
    s.rows.push({ id: L.uid('b'), start: st, end: hm(Math.min(sm + 60, 1439)), act: 'studio', note: '' });
    renderSheet();
  },
  'erow-del'(el) { const s = ui.sheet; s.rows = readEditRows(); s.rows.splice(Number(el.dataset.i), 1); renderSheet(); },
  'edit-save'() {
    const s = ui.sheet;
    s.rows = readEditRows();
    const { errors, blocks } = validateBlocks(s.rows.filter((r) => r.start || r.end));
    if (errors.length) { s.errors = errors; renderSheet(); return; }
    const clean = blocks.map((b) => ({ id: b.id || L.uid('b'), start: b.start, end: b.end, act: b.act, note: b.note || '', provisional: false, ...(b.context?{context:b.context}:{}) }));
    const wd = weekday(s.date);
    if(s.scope==='template'){
      try{
        const next=load(localStorage).state;
        const changes=[{weekday:wd,expectedBlocks:next.template[wd]||[],blocks:clean},...(s.copy||[]).map(d=>({weekday:d,expectedBlocks:next.template[d]||[],blocks:clean.map(b=>({...b,id:L.uid('b')}))}))];
        const from=changeWeeklyTemplate(next,changes,now(),{protectFixed:false});
        if(from){next.remotePlanUndo=null;replanCampaigns(next,now());save(localStorage,next);state=next;scheduleSnapshot();scheduleSync();}
        closeSheet();render();toast(from?'Modello aggiornato da '+longDate(from):'Modello invariato');return;
      }catch(e){s.errors=[e.message];renderSheet();return;}
    }
    commit((st) => {
      if (s.scope === 'week') {
        const k = isoWeek(s.date);
        st.weekOverrides[k] = { ...(st.weekOverrides[k] || {}), [wd]: clean };
      } else {
        st.dateOverrides[s.date] = clean;
      }
    }, { resync: true });
    closeSheet();
    toast(s.scope === 'template' ? 'Modello aggiornato' : s.scope === 'week' ? 'Modificata solo questa settimana' : 'Modificata solo questa data');
  },
  'reset-day'(el) {
    const date = el.dataset.date;
    const { source } = dayPlan(state, date);
    commit((st) => {
      if (source === 'date') delete st.dateOverrides[date];
      else if (source === 'week') {
        const k = isoWeek(date), wd = weekday(date);
        if (st.weekOverrides[k]) { delete st.weekOverrides[k][wd]; if (!Object.keys(st.weekOverrides[k]).length) delete st.weekOverrides[k]; }
      }
    }, { resync: true });
  },
  'issue-ok'(el) { commit((s) => { s.issuesResolved[el.dataset.id] = Date.now(); }); },

  // stats + to-do list
  'stats-week'(el) { ui.statsDate = addDays(ui.statsDate || today(), Number(el.dataset.d)); render(); },
  'goto-todos'() { ui.tab = 'todos'; location.hash = 'todos'; render(); },
  'todo-filter'(el) {
    if (['open', 'done', 'all','want'].includes(el.dataset.filter)) ui.todoFilter = el.dataset.filter;
    render();
  },
  'bl-quick-add'() {
    try {
      const input = normalizeTaskInput({
        text: $('#q-text').value, priority: $('#q-priority').value,
        act: $('#q-act').value, due: $('#q-due').value, importance:$('#q-importance').value,intent:ui.todoFilter==='want'?'want':'must',
      }, state.activities);
      ui.todoFilter=input.intent==='want'?'want':'open';
      commit((st) => {const target=input.intent==='want'?(st.wants||=[]):st.backlog;if(input.intent==='want'&&target.length>=2000)throw Error('Archivio Voglio pieno');target.push({ id: L.uid('k'), ...input, done: false, at: Date.now() });},{resync:true});
      toast('Attività aggiunta alla checklist');
    } catch (err) { toast(err.message, 5000); }
  },
  'bl-add'() { openSheet({ type: 'backlog' }); },
  'bl-edit'(el) { openSheet({ type: 'backlog', id: el.dataset.id }); },
  'bl-save'() {
    try {
      const input = normalizeTaskInput({
        text: $('#b-text').value, priority: $('#b-priority').value,
        act: $('#b-act').value, due: $('#b-due').value,importance:$('#b-importance').value,intent:(ui.sheet?.id?findTask(state,ui.sheet.id)?.intent==='want':ui.todoFilter==='want')?'want':'must',
      }, state.activities);
      const id = ui.sheet?.id;
      if (id && !findTask(state,id)) throw new Error('Attività non trovata');
      const existing=findTask(state,id);
      if(state.taskFocus?.taskId===id&&existing&&input.act!==existing.act)throw Error('Termina prima il timer');
      if(existing?.campaignId&&(input.act!==existing.act||input.due!==existing.due))throw Error('Modifica materia o scadenza tramite piano di campagna');
      commit((st) => {
        if (id) Object.assign(findTask(st,id), input);
        else {const target=input.intent==='want'?(st.wants||=[]):st.backlog;if(input.intent==='want'&&target.length>=2000)throw Error('Archivio Voglio pieno');target.push({ id: L.uid('k'), ...input, done: false, at: Date.now() });}
      }, { resync: true });
      closeSheet();
      toast(id ? 'Attività aggiornata' : 'Attività aggiunta');
    } catch (err) { toast(err.message, 5000); }
  },
  'bl-toggle'(el) {
    commit((st) => {
      const x = findTask(st,el.dataset.id);
      if (x) { x.done = el.checked; x.completedAt = x.done ? Date.now() : null; }
    }, { resync: true });
    if(state.campaigns?.some(c=>c.active&&c.autoPlan)){replanIfNeeded(true);render();}
  },
  'bl-move'(el){const id=el.dataset.id,dest=el.dataset.dest,t=findTask(state,id);if(!t)return;if(dest==='want'&&(t.due||t.remindAt)&&!confirm('Spostare in Voglio? Scadenza e promemoria verranno sospesi, non cancellati.'))return;if(taskMutation(s=>moveTask(s,id,dest))){closeSheet();toast(dest==='want'?'Spostato in Voglio':'Spostato in Devo');}},
  'bl-del'(el) {
    const id = el.dataset.id;
    if(state.taskFocus?.taskId===id){toast('Termina prima il timer di questa attività');return;}
    if(state.backlog.find(x=>x.id===id)?.campaignId){toast('Obiettivo di campagna: conserva lo storico e modifica il piano tramite importazione');return;}
    if (!findTask(state,id) || !confirm('Eliminare definitivamente questa attività?')) return;
    commit((st) => { st.backlog = st.backlog.filter((x) => x.id !== id);st.wants=(st.wants||[]).filter(x=>x.id!==id); }, { resync: true });
    if (ui.sheet?.id === id) closeSheet();
    toast('Attività eliminata');
  },

  // Explicit daily presence; dates when alone never consume an idea.
  'care-together'() { openSheet({type:'care-context'}); },
  'care-alone'() {
    const date = today();
    commit(st => {
      st.settings.carePresence = normalizePresence(date, false, []);
      st.settings.careDays = (st.settings.careDays || []).filter(x => x !== date);
    }, {resync:true});
    toast('Oggi solo promemoria personali');
  },
  'care-save'() {
    try {
      const date = today();
      const slots = [...document.querySelectorAll('[data-care-slot]:checked')].map(x=>x.dataset.careSlot);
      const selected = normalizePresence(date, true, slots);
      commit(st => {
        st.settings.carePresence = selected;
        st.settings.careDays = [...new Set([...(st.settings.careDays || []), date])]
          .sort().slice(-200);
        st.settings.habits.care = {enabled:true,time:'07:05'};
      }, {resync:true});
      closeSheet();
      toast('Giornata salvata: suggerimenti filtrati');
    } catch(err) { toast(err.message, 5000); }
  },
  'care-solo-save'() {
    const enabled=$('#care-solo-push')?.checked;
    commit(st => { st.settings.habits.personalPause = {enabled:!!enabled,time:'15:45'}; },
      {resync:true});
    toast('Pausa personale aggiornata');
  },

  // Rituals: never copy third-party reproductive-health data into the global state or backup.
  'open-rituals'() { ui.tab = 'rituali'; location.hash = 'rituali'; render(); window.scrollTo(0, 0); },
  'ritual-quote-save'() {
    const time = $('#r-quote-time')?.value;
    const n = parseHM(time);
    if (n == null || n >= 1440) { toast('Orario non valido', 5000); return; }
    commit((st) => {
      st.settings.habits.quote = { enabled: $('#r-quote-enable').checked, time };
    }, { resync: true });
    toast('Notifica del mattino aggiornata');
  },
  'ritual-relationship-save'() {
    const enabled = $('#r-care-notify').checked;
    const raw = {
      consent: $('#r-consent').checked,
      lastStart: $('#r-start').value,
      cycleDays: Number($('#r-days').value),
      periodDays: Number($('#r-period').value),
      regular: $('#r-regular').checked,
      gestures: GESTURES.filter((g) => document.querySelector(`[data-gesture="${g.id}"]`)?.checked).map((g) => g.id),
    };
    try {
      saveRelationship(localStorage, raw, today());
      commit((st) => { st.settings.habits.care = { enabled, time: '07:05' }; }, { resync: true });
      toast('Preferenze salvate solo su questo dispositivo');
    } catch (err) { toast(`Salvataggio non riuscito: ${err.message}`, 6000); }
  },
  'ritual-relationship-delete'() {
    if (!confirm('Eliminare i dati locali sul ciclo e le preferenze? Il promemoria verrà disattivato.')) return;
    deleteRelationship(localStorage);
    commit((st) => { st.settings.habits.care = { enabled: false, time: '07:05' }; }, { resync: true });
    toast('Dati della relazione eliminati dal dispositivo');
  },

  // more
  'focus-default'(el) { commit((s) => { s.settings.focusMinutes = Number(el.dataset.min); }); },
  sound(el) { commit((s) => { s.settings.sound = el.checked; }); },
  'habits-save'() {
    const t = (id) => document.getElementById(id)?.value;
    const hours = ['h-bottle-at', 'h-water-from', 'h-water-to', 'h-shutdown-at', 'h-bedtime-at'].map(t);
    if (hours.some((v) => v == null || parseHM(v) == null || parseHM(v) >= 1440)
        || parseHM(hours[1]) > parseHM(hours[2])) {
      toast('Controlla gli orari dei promemoria', 5000); return;
    }
    commit((st) => {
      st.settings.habits = {
        ...st.settings.habits,
        bottle: { enabled: $('#h-bottle-on').checked, time: hours[0] },
        water: { enabled: $('#h-water-on').checked, from: hours[1], to: hours[2], everyMinutes: 120 },
        shutdown: { enabled: $('#h-shutdown-on').checked, time: hours[3] },
        bedtime: { enabled: $('#h-bedtime-on').checked, time: hours[4] },
      };
    }, { resync: true });
    toast('Promemoria salvati');
  },
  'adv-save'() {
    commit((s) => { s.settings.pushApi = $('#f-api').value.trim(); s.settings.ntfyTopic = $('#f-ntfy').value.trim(); }, { resync: true });
    toast('Salvato');
  },
  async 'push-on'(el) {
    el.disabled = true;
    try {
      const push = await P.enable(state, $('#f-enroll')?.value.trim());
      commit((s) => { s.settings.push = push; });
      await syncNow(true);
      toast('Notifiche attive');
    } catch (err) { toast(err.message, 6000); render(); }
  },
  async 'push-off'() {
    const push = state.settings.push;
    commit((s) => { s.settings.push = null; });
    if (push) await P.disable(push);
    toast('Notifiche disattivate');
  },
  async 'push-test'() {
    try { await P.test(state.settings.push); toast('Prova inviata: dovrebbe arrivare entro pochi secondi'); } catch (err) { pushError(err); }
  },
  async 'push-sync'() { await syncNow(true); toast(state.settings.push?.error ? state.settings.push.error : 'Promemoria aggiornati'); },
  backup() {
    const copy = JSON.parse(JSON.stringify(state));
    if (copy.settings.push) copy.settings.push = null; // device credential stays on the device
    const text = exportBackup(copy, localStorage);
    const name = `aurelius-backup-${today()}.json`;
    const file = new File([text], name, { type: 'application/json' });
    const done = () => commit((s) => { s.lastBackupAt = Date.now(); });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).then(done).catch(() => {});
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      done();
    }
  },
  restore() { $('#f-restore').click(); },
  'plan-import'() { $('#f-plan').click(); },
};

async function onRestoreFile(file) {
  try {
    const text = await file.text();
    const next = importBackup(text, state);
    if (!confirm('Sostituire i dati attuali con questo backup? Una copia dei dati attuali resta salvata.')) return;
    localStorage.setItem(`aurelius.v2.before-restore.${Date.now()}`, JSON.stringify(state));
    next.settings.push = state.settings.push;
    state = next;
    persist();
    scheduleSync();
    render();
    toast('Backup ripristinato');
  } catch (err) { toast(err.message, 6000); }
}

async function onPlanFile(file) {
  try {
    if (file.size > 100_000) throw new Error('File del piano troppo grande');
    const plan = JSON.parse(await file.text());
    const result = applyPlanPatch(load(localStorage).state, plan, now());
    if (result.alreadyApplied) { toast('Piano già importato; nessun duplicato'); return; }
    if (!confirm(`Importare ${result.backlogAdded} attività e aggiornare ${result.daysEdited} giornate${result.campaignsAdded?` e ${result.campaignsAdded} campagne`:''}? Il registro delle ore già svolte resterà intatto. I dati rimarranno su questo dispositivo.`)) return;
    // Re-read after the confirmation; a concurrent edit must not be overwritten.
    const fresh=applyPlanPatch(load(localStorage).state,plan,now());
    if(fresh.alreadyApplied){toast('Piano già importato; nessun duplicato');return;}
    save(localStorage,fresh.state);state=fresh.state;scheduleSnapshot();scheduleSync();render();
    toast('Piano personale importato');
  } catch (err) { toast(`Importazione non riuscita: ${err.message}`, 7000); }
}

// ---------- push sync ----------

let syncTimer = null;
function scheduleSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(false), 1500);
}

function pushError(err) {
  const msg = err.status === 401 || err.status === 404 ? 'Registrazione notifiche non più valida: disattiva e riattiva' : `Notifiche: ${err.message}`;
  commit((s) => { if (s.settings.push) s.settings.push.error = msg; }, { repaint: ui.tab === 'altro' });
}

// One sync at a time; changes made meanwhile trigger one more sync afterwards. Each schedule carries an
// increasing revision so the worker can also ignore an older one that arrives late.
let syncing = null, syncAgain = false;
function syncNow(force) {
  if(remoteBusy){scheduleSync();return Promise.resolve();}
  if (syncing) { syncAgain = true; return syncing; }
  syncing = (async () => {
    try { await syncOnce(force); } finally { syncing = null; }
    if (syncAgain) { syncAgain = false; await syncNow(true); }
  })();
  return syncing;
}

async function syncOnce(force) {
  const push = state.settings.push;
  if (!push || !navigator.onLine) return;
  const base = location.origin + location.pathname.replace(/index\.html$/, '');
  const items = reminderItems(state, now(), base, undefined, loadRelationship(localStorage), ideas());
  const hash = P.hashItems(items, state.settings.ntfyTopic);
  if (!force && hash === push.syncedHash && now() - (push.lastSync || 0) < 6 * 3600e3) return;
  const rev = Math.max(Date.now(), (push.rev || 0) + 1);
  commit((s) => { if (s.settings.push) s.settings.push.rev = rev; }, { repaint: false });
  try {
    await P.sync(push, items, state.settings.ntfyTopic, rev);
    commit((s) => { if (s.settings.push) Object.assign(s.settings.push, { syncedHash: hash, lastSync: Date.now(), error: '' }); },
      { repaint: ui.tab === 'altro' });
  } catch (err) { pushError(err); }
}

// ---------- sound ----------

let audio = null;
function unlockAudio() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch { audio = null; }
}
function chime() {
  if (!state.settings.sound || !audio) return;
  try {
    const t0 = audio.currentTime;
    for (const [i, f] of [660, 880, 990].entries()) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, t0 + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.25, t0 + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.18 + 0.5);
      o.connect(g).connect(audio.destination);
      o.start(t0 + i * 0.18); o.stop(t0 + i * 0.18 + 0.55);
    }
  } catch { /* ignore */ }
}

// ---------- render loop ----------

function render() {
  for (const b of document.querySelectorAll('#nav button')) {
    b.classList.toggle('on', b.dataset.tab === ui.tab);
    if (b.dataset.tab === 'ora') {
      const n = pendingList().filter(o => partsAt(o.endMs, tz()).date === today()).length + T.unconfirmedSessions(state).length;
      b.innerHTML = `Ora${n ? `<span class="dot">${n}</span>` : ''}`;
    }
  }
  const main = $('#main');
  if(main.querySelector('[data-home-wants]'))ui.homeWants=main.querySelector('[data-home-wants]').open;
  if(main.querySelector('#radar-home details'))ui.homeRadar=main.querySelector('#radar-home details').open;
  if(main.querySelector('[data-home-campaign]'))ui.campaignOpen=new Set([...main.querySelectorAll('[data-home-campaign][open]')].map(e=>e.dataset.homeCampaign));
  if(main.querySelector('[data-more-section]'))ui.moreOpen=new Set([...main.querySelectorAll('[data-more-section][open]')].map(e=>e.dataset.moreSection));
  document.documentElement.classList.toggle('micro-reading',ui.tab==='microlearning');
  document.documentElement.classList.toggle('reading',ui.tab==='rituali'&&!!articleSelection);
  main.innerHTML = ui.tab==='microlearning'?renderMicro(micro,esc,state.microSaved||[],microMode):ui.tab==='inbox'?renderInbox(state,esc,!!localStorage.getItem(PERSONAL_AUTH),inboxStatus,inboxDraft)+privateControls():ui.tab==='idee'?renderIdeas(ideas(),today(),!!state.settings.habits.ideas?.enabled,esc)+renderPersonalItems(state,esc,'idea'):ui.tab==='spesa'?renderShopping(state.shopping||[],esc):ui.tab === 'rituali'
    ? (articleSelection?'':'<nav class="btns ritual-shortcuts" aria-label="Esplora e annota"><a class="btn" href="#inbox">Appunti</a><a class="btn" href="#microlearning">Microlearning</a></nav>')+renderEditorial(editorial,articleSelection,esc,localStorage,`<div id="radar-ritual">${renderRadar(radarResult,now(),true,false)}</div>`)+(articleSelection?'':viewRituals(today(), loadRelationship(localStorage), state.settings.habits,
        state.settings.carePresence, state.settings.careDays || [], esc, !!editorial?.edition))
    : ui.tab === 'piano' ? viewPlan() : ui.tab === 'todos'
    ? renderTodos(state, ui.todoFilter, today(), { esc, actOptions, sw, actName, dur })
    : ui.tab==='chiusura'?viewClosing(): ui.tab === 'stats' ? viewStats() : ui.tab === 'altro' ? viewMore() : viewNow();
  ui.lastPaint = now();
  paintPrivateStatus();
  syncTaskWakeLock();
}

/** Timer reaching its planned length stops at that instant (also after the app was closed for hours). */
function settleTimer() {
  const t = state.timer;
  if (!t || t.since == null) return false;
  const reached = T.plannedReachedAt(t);
  if (reached == null || reached > now()) return false;
  commit((s) => T.stop(s, now(), reached), { repaint: false, resync: true });
  return true;
}

function tick() {
  const t = now();
  updateTaskClock(t);
  if(today()!==lastCampaignDay){replanIfNeeded();}
  if(!articleSelection&&editorialDate!==romeDate(t))refreshEditorial();
  let repaint = false;
  if (settleTimer()) { chime(); toast('Focus completato: conferma la sessione'); repaint = true; }
  // Block boundaries since last tick.
  const { current } = nowAndNext(state, t);
  const curId = current?.id || null;
  if (ui.lastEnded !== null && curId !== ui.lastEnded) { chime(); repaint = true; }
  ui.lastEnded = curId;
  if (ui.tab === 'ora' && state.timer) {
    const el = $('#tclock');
    if (el) el.textContent = clock(state.timer.plannedMin * MIN - T.elapsedMs(state.timer, t));
  }
  const typing = ui.sheet || document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
  if (!typing && (repaint || (ui.tab === 'ora' && t - ui.lastPaint > 20000))) render();
}

// ---------- wiring ----------

document.addEventListener('click', (ev) => {
  const tab = ev.target.closest('#nav button');
  if (tab) {
    // One render per navigation: changing the hash already dispatches the route handler.
    // Do not replace file inputs or other controls a second time after navigation.
    if (location.hash === '#' + tab.dataset.tab) { ui.tab = tab.dataset.tab; render(); window.scrollTo(0, 0); }
    else location.hash = tab.dataset.tab;
    return;
  }
  if (ev.target.id === 'sheet') { closeSheet(); return; }
  const el = ev.target.closest('[data-act]');
  if (!el || el.tagName === 'INPUT') return;
  if(el.dataset.act==='reader-reset'){saveReaderPreferences(localStorage,{theme:'paper',font:'serif',size:20});scheduleSnapshot();render();return;}
  const fn = actions[el.dataset.act];
  if (fn) { ev.preventDefault(); fn(el); }
});
document.addEventListener('change', (ev) => {
  const el = ev.target;
  if(el.dataset.reader){saveReaderPreferences(localStorage,{[el.dataset.reader]:el.value});scheduleSnapshot();return;}
  if(['ideas-file','shopping-file'].includes(el.id)&&el.files[0]){const kind=el.id,file=el.files[0];file.text().then(text=>{if(text.length>500000)throw Error('File troppo grande');const data=JSON.parse(text);if(kind==='ideas-file'){const catalog=validateCatalog(data);const merged=new Map(ideas().map(x=>[x.id,x]));catalog.forEach(x=>merged.set(x.id,x));commit(s=>{s.ideaCatalog=[...merged.values()];},{resync:true});}else{const list=mergeShopping(state.shopping||[],data.items);commit(s=>{s.shopping=list;});}toast('Dati uniti sul dispositivo');}).catch(e=>toast(e.message,6000));el.value='';return;}
  if (el.id === 'f-restore' && el.files[0]) { onRestoreFile(el.files[0]); el.value = ''; return; }
  if (el.id === 'f-plan' && el.files[0]) { onPlanFile(el.files[0]); el.value = ''; return; }
  if (el.tagName === 'INPUT' && el.type === 'checkbox' && el.dataset.act && actions[el.dataset.act]) actions[el.dataset.act](el);
  if (el.closest('#rows')) updateRemain();
  if (el.name === 'scope' && ui.sheet?.type === 'edit') { ui.sheet.rows = readEditRows(); renderSheet(); }
});
document.addEventListener('input', (ev) => { if (ev.target.closest('#rows')) updateRemain(); if(ev.target.id==='inbox-text'){inboxDraft=ev.target.value;try{sessionStorage.setItem('aurelius.inbox.draft',inboxDraft);}catch{/* editor remains usable */}} });
document.addEventListener('visibilitychange', () => {
  syncTaskWakeLock();
  if (document.visibilityState === 'visible') {settleTimer();render();refreshPrivate(true);refreshRadar();if(ui.tab==='microlearning')refreshMicro(/^#microlearning\/\d/.test(location.hash)?microDate:romeDate());syncFeedback(localStorage,P.apiBase(state));if(!articleSelection&&editorialDate!==romeDate())refreshEditorial();}
});
window.addEventListener('hashchange',()=>{route();render();window.scrollTo(0,0);});
window.addEventListener('online',()=>{refreshPrivate(true);refreshRadar();refreshEditorial(articleSelection?editorialDate:romeDate());syncFeedback(localStorage,P.apiBase(state));});
window.addEventListener('offline',()=>paintPrivateStatus());
window.addEventListener('pageshow',ev=>{if(ev.persisted)refreshPrivate(true);});
window.addEventListener('storage', (ev) => { if (ev.key === 'aurelius.v2') { state = load(localStorage).state; scheduleSnapshot(); render(); } });

function route() {
  const q = new URLSearchParams(location.search);
  const h = location.hash.replace('#', '');
  articleSelection=null;
  if(h==='microlearning'||h.startsWith('microlearning/')){const part=h.split('/')[1];ui.tab='microlearning';microMode=['archive','saved'].includes(part)?part:'feed';const d=/^\d{4}-\d{2}-\d{2}$/.test(part||'')?part:romeDate();if(microDate!==d||!microRequest)refreshMicro(d);}
  if(h.startsWith('article/')){const [,id,date]=h.split('/');if(/^[a-z0-9_-]{1,80}$/.test(id)&&/^\d{4}-\d{2}-\d{2}$/.test(date)){ui.tab='rituali';articleSelection=id;refreshEditorial(date);}}
  if(h==='relationship')ui.tab='rituali';
  if (['ora', 'piano', 'todos', 'stats', 'altro', 'rituali','idee','spesa','inbox','chiusura'].includes(h)) ui.tab = h;
  const occId = q.get('occ');
  if (occId) {
    ui.tab = 'ora';
    const occ = findOccurrence(state, occId);
    if (occ) openSheet({ type: 'occ', occId: occ.id });
  }
  if (q.get('timer')) ui.tab = 'ora';
  if(q.get('edition')&&h==='rituali'){const date=q.get('edition');if(/^\d{4}-\d{2}-\d{2}$/.test(date)){ui.tab='rituali';articleSelection='philosophy';refreshEditorial(date);history.replaceState(null,'',location.pathname+'#article/philosophy/'+date);}}
  if(ui.tab==='rituali'&&!articleSelection&&editorialDate!==romeDate())refreshEditorial();
  if (occId || q.get('timer')) history.replaceState(null, '', location.pathname + (ui.tab !== 'ora' ? '#' + ui.tab : ''));
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', (ev) => {
    if (ev.data?.type === 'open' && ev.data.url) { history.replaceState(null, '', ev.data.url); route(); render(); }
  });
}

settleTimer();
route();
render();
if (notice) toast(notice, 6000);
refreshPrivate(true);
setInterval(tick, 1000);
if(!editorialRequest)refreshEditorial();
syncFeedback(localStorage,P.apiBase(state));
refreshRadar();
setInterval(()=>{if(document.visibilityState==='visible'){refreshPrivate();refreshRadar();}},60000);
window.__aurelius = { get state() { return state; }, render, now };

function privateControls(){
 if(!localStorage.getItem(PERSONAL_AUTH))return '';
 return `<section class="card private-status"><h2>Memoria privata</h2><p class="small">Una copia distinta per ogni dispositivo nel repository privato: piano, attività, storico, appunti, preferite e preferenze di lettura. I dati sanitari del calendario indicativo restano locali. Elaborazione tramite Cloudflare, GitHub e ChatGPT. Credenziali e sottoscrizioni push restano fuori dalla copia. Il ripristino fra dispositivi resta esplicito tramite backup: nessuna copia remota sostituisce automaticamente il piano locale.</p><label><input type="checkbox" data-act="private-sync-toggle" ${state.settings.privateSync!==false?'checked':''}> Copia privata automatica</label><label><input type="checkbox" data-act="ai-suggestions-toggle" ${state.settings.aiSuggestions!==false?'checked':''}> Suggerimenti personalizzati nelle notifiche</label><p class="small mut">Fino a tre al giorno, fra le 8 e le 21, evitando studio e lezioni. Per attivarli servono il Worker aggiornato e le notifiche abilitate su questo dispositivo.</p><label><input type="checkbox" data-act="remote-plan-toggle" ${state.settings.remotePlans===true?'checked':''}> Accetta aggiornamenti di piano da chat</label><p class="small mut">Richiede Worker aggiornato e notifiche collegate. Le modifiche vengono controllate automaticamente. Il piano non riscrive blocchi trascorsi o registrati; i conflitti sono segnalati.</p><div class="btns"><button class="btn sm" data-act="remote-plan-now">Controlla piano remoto</button>${state.remotePlanUndo?'<button class="btn sm ghost" data-act="remote-plan-undo">Annulla ultimo aggiornamento</button>':''}</div><p id="remote-plan-status" role="status" class="small">${esc(remoteStatus||'Non verificato')}</p><button class="btn sm" data-act="private-sync-now">Aggiorna copia privata</button><button class="btn sm ghost" data-act="private-new-client">Nuova identità copia (solo se necessario)</button><p id="private-sync-status" role="status" class="small">${esc(privateStatus||'In attesa della prima copia privata.')}</p></section>`;
}
