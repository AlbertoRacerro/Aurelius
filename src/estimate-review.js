// Descriptive evidence only. No automatic changes to goals, dates or estimated minutes.
import {partsAt} from './time.js';
const MIN=60000;
function median(xs){const a=xs.slice().sort((x,y)=>x-y),n=a.length;return n%2?a[(n-1)/2]:(a[n/2-1]+a[n/2])/2;}
export function estimateReview(state,fromDate,toDate,now=Date.now()){
 const tz=state.settings.tz,groups=new Map(),byTask=new Map();
 for(const r of state.taskRuns||[]){const a=byTask.get(r.taskId)||[];a.push(r);byTask.set(r.taskId,a);}
 for(const task of state.backlog||[]){
  if(!task.done||!task.campaignId)continue;
  const rs=(byTask.get(task.id)||[]).slice().sort((a,b)=>a.startedAt-b.startedAt);
  const last=rs.at(-1),first=rs[0]?.estimateAtStart;
  if(!first||!last?.completed||last.endedAt>now||rs.filter(r=>r.completed).length!==1)continue;
  const date=partsAt(last.endedAt,tz).date;
  if(date<fromDate||date>toDate||first.campaignId!==task.campaignId||first.stage!==task.stage)continue;
  // Old/mixed estimates and reopened tasks cannot be compared reliably.
  if(rs.some((r,i)=>r.act!==task.act||!r.estimateAtStart||r.estimateAtStart.minutes!==first.minutes||r.estimateAtStart.campaignId!==first.campaignId||r.estimateAtStart.stage!==first.stage||(i>0&&r.startedAt<rs[i-1].endedAt)))continue;
  const measured=rs.reduce((sum,r)=>sum+r.elapsedMs,0)/MIN;
  if(!Number.isFinite(measured)||measured<1||!Number.isInteger(first.minutes)||first.minutes<1)continue;
  const key=first.campaignId+'~'+first.stage,a=groups.get(key)||{campaignId:first.campaignId,stage:first.stage,samples:[]};
  a.samples.push(measured/first.minutes);groups.set(key,a);
 }
 return [...groups.values()].map(({campaignId,stage,samples})=>({campaignId,stage,count:samples.length,medianRatio:samples.length>=3?median(samples):null,minRatio:samples.length>=3?Math.min(...samples):null,maxRatio:samples.length>=3?Math.max(...samples):null}));
}
