// Task duration and Pomodoro are separate clocks. No study time is inferred from elapsed wall time.
import {findTask} from './todos.js';
import {uid,gaps} from './ledger.js';
import {partsAt} from './time.js';
const MIN=60000, MAX_RUN=6*60*MIN;
const phases=['focus','break','paused'];
const num=x=>Number.isSafeInteger(x)&&x>=0;
const duration=x=>Number.isInteger(x)&&x>=1&&x<=120;
const estimate=x=>x===undefined||(x&&Number.isInteger(x.minutes)&&x.minutes>=1&&x.minutes<=720&&id(x.campaignId)&&['coverage','recall','application','exam-ready'].includes(x.stage));
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(x);
export function validTaskFocus(t){
 if(t===null||t===undefined)return true;
 return !!t&&id(t.id)&&id(t.taskId)&&id(t.act)&&num(t.startedAt)&&num(t.phaseAt)&&t.phaseAt>=t.startedAt&&phases.includes(t.phase)&&duration(t.focusMin)&&duration(t.breakMin)&&estimate(t.estimateAtStart)&&num(t.phaseProgressMs)&&['focus','break'].includes(t.resumePhase)&&Array.isArray(t.segments)&&t.segments.length<=500&&t.segments.every((x,i)=>x&&['focus','break'].includes(x.kind)&&num(x.s)&&num(x.e)&&x.s>=t.startedAt&&x.e>x.s&&x.e<=t.phaseAt&&(!i||x.s>=t.segments[i-1].e));
}
export function stale(t,now,tz='Europe/Rome'){
 return !num(now)||now<t.phaseAt||(t.phase!=='paused'&&(now-t.phaseAt>MAX_RUN||partsAt(now,tz).date!==partsAt(t.phaseAt,tz).date));
}
export function clocks(t,now){
 const segments=t.segments.slice();
 if(t.phase!=='paused'&&now>t.phaseAt)segments.push({kind:t.phase,s:t.phaseAt,e:now});
 const sum=kind=>segments.filter(x=>x.kind===kind).reduce((a,x)=>a+x.e-x.s,0);
 return {focusMs:sum('focus'),breakMs:sum('break'),elapsedMs:sum('focus')+sum('break'),leftMs:t.phase==='paused'?0:Math.max(0,(t.phase==='focus'?t.focusMin:t.breakMin)*MIN-t.phaseProgressMs-Math.max(0,now-t.phaseAt))};
}
export function startTask(state,taskId,now,{focusMin=25,breakMin=5}={}){
 if(state.timer||state.taskFocus)throw Error('C’è già un timer in corso');
 const task=findTask(state,taskId);
 if(!task||task.done||!id(task.id)||!id(task.act)||!state.activities.some(a=>a.id===task.act))throw Error('Obiettivo non disponibile');
 if(!num(now)||!duration(focusMin)||!duration(breakMin))throw Error('Durata non valida');
 state.taskFocus={id:uid('tf'),taskId:task.id,act:task.act,startedAt:now,phase:'focus',phaseAt:now,focusMin,breakMin,phaseProgressMs:0,resumePhase:'focus',segments:[]};
 const baseline={minutes:task.estimatedMinutes,campaignId:task.campaignId,stage:task.stage};
 if(estimate(baseline))state.taskFocus.estimateAtStart=baseline;
 return state.taskFocus;
}
function closePhase(t,at){
 if(at<t.phaseAt)throw Error('Orario non valido');
 if(t.phase!=='paused'&&at>t.phaseAt){
  if(t.segments.length>=500)throw Error('Sessione troppo lunga: termina l’obiettivo');
  t.segments.push({kind:t.phase,s:t.phaseAt,e:at});
 }
}
export function changePhase(state,phase,now){
 const t=state.taskFocus;
 if(!t||!phases.includes(phase)||!num(now))throw Error('Timer non valido');
 if(t.phase===phase)return;
 if(stale(t,now,state.settings.tz))throw Error('Timer da recuperare prima di proseguire');
 const previous=t.phase;
 closePhase(t,now);
 if(phase==='paused'){t.phaseProgressMs+=now-t.phaseAt;t.resumePhase=previous;}
 else if(previous!=='paused'||phase!==t.resumePhase){t.phaseProgressMs=0;t.resumePhase=phase;}
 t.phase=phase;t.phaseAt=now;
}
// A forgotten running phase is never recorded automatically: discard it or finish it at a confirmed instant.
export function finishTask(state,now,{complete=false,confirmedEnd=null}={}){
 const t=state.taskFocus;if(!t)return null;
 if(!num(now)||now<t.phaseAt)throw Error('Orario non valido');
 const needs=stale(t,now,state.settings.tz);
 if(needs&&confirmedEnd===null)throw Error('Conferma l’orario di fine della fase rimasta aperta');
 const end=confirmedEnd===null?now:confirmedEnd;
 if(!num(end)||end<t.phaseAt||end>now)throw Error('Fine non valida');
 if(t.phase!=='paused'&&end-t.phaseAt>MAX_RUN)throw Error('Fase troppo lunga: correggi l’orario');
 const task=findTask(state,t.taskId);
 if(complete&&!task)throw Error('Obiettivo non trovato');
 const copy=structuredClone(t);closePhase(copy,end);
 const times=clocks({...copy,phase:'paused'},end);
 const run={id:t.id,taskId:t.taskId,act:t.act,startedAt:t.startedAt,endedAt:end,segments:copy.segments,...times,completed:!!complete,credited:false};
 if(t.estimateAtStart)run.estimateAtStart=structuredClone(t.estimateAtStart);
 state.taskRuns||=[];
 if(state.taskRuns.length>=2000)throw Error('Archivio timer pieno: esporta un backup');
 if(state.taskRuns.some(x=>x.id===run.id))throw Error('Sessione già salvata');
 state.taskRuns.push(run);state.taskFocus=null;
 if(complete){task.done=true;task.completedAt=now;}
 return run;
}
// Explicit confirmation only. Existing ledger intervals always win; no duplicate minutes are added.
export function creditRun(state,runId,minutes,now){
 const r=(state.taskRuns||[]).find(x=>x.id===runId);
 if(!r||r.credited)return 0;
 if(!num(now)||!Number.isFinite(minutes)||minutes<0||minutes*MIN>r.focusMs||!state.activities.some(a=>a.id===r.act))throw Error('Minuti non validi');
 let left=Math.round(minutes*MIN), total=0;
 const covered=state.entries.filter(x=>!x.deleted).map(x=>({s:x.start,e:x.end}));
 const add=[];
 for(const x of r.segments.filter(s=>s.kind==='focus')){
  for(const g of gaps(covered,x.s,Math.min(x.e,now))){
   const take=Math.min(left,g.e-g.s);if(take<=0)continue;
   add.push({id:uid(),start:g.s,end:g.s+take,act:r.act,src:'timer',session:r.id,at:now,approx:true});left-=take;total+=take;
  }
 }
 state.entries.push(...add);r.credited=true;r.creditedMs=total;return total/MIN;
}

export function validTaskRuns(runs){
 if(runs===undefined)return true;
 if(!Array.isArray(runs)||runs.length>2000)return false;
 const seen=new Set();
 return runs.every(r=>{
  if(!r||!id(r.id)||seen.has(r.id)||!id(r.taskId)||!id(r.act)||!num(r.startedAt)||!num(r.endedAt)||r.endedAt<r.startedAt||typeof r.completed!=='boolean'||typeof r.credited!=='boolean'||!estimate(r.estimateAtStart)||!Array.isArray(r.segments)||r.segments.length>500)return false;
  seen.add(r.id);
  if(!r.segments.every((x,i)=>x&&['focus','break'].includes(x.kind)&&num(x.s)&&num(x.e)&&x.s>=r.startedAt&&x.e>x.s&&x.e<=r.endedAt&&(!i||x.s>=r.segments[i-1].e)))return false;
  const times=clocks({segments:r.segments,phase:'paused'},r.endedAt);
  return r.focusMs===times.focusMs&&r.breakMs===times.breakMs&&r.elapsedMs===times.elapsedMs&&(!r.credited||(num(r.creditedMs)&&r.creditedMs<=r.focusMs));
 });
}
