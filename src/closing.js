// Local-only evening handoff. No background AI request, no score or mandatory journal.
import {partsAt,instantOf,addDays,dur} from './time.js';
import {effective} from './ledger.js';
export const CHAT_KEY='aurelius.closing.chat.v1';
export function chatUrl(value){
 if(!value||!value.trim())return '';
 let u;try{u=new URL(value.trim());}catch{throw Error('Inserisci il link HTTPS della chat');}
 if(u.origin!=='https://chatgpt.com'||u.username||u.password||u.search||u.hash||!/^\/(?:c\/[A-Za-z0-9-]+|g\/[A-Za-z0-9_-]+\/c\/[A-Za-z0-9-]+)\/?$/.test(u.pathname))throw Error('Usa un link diretto a una chat ChatGPT, senza parametri');
 return u.href;
}
export function eveningSummary(state,now=Date.now()){
 const tz=state.settings.tz,date=partsAt(now,tz).date,start=instantOf(date,0,tz);
 const subjects=new Set(state.activities.filter(a=>a.study===true).map(a=>a.id));
 const minutes=effective({...state,entries:state.entries.filter(e=>!e.unconfirmed)},start,now).filter(e=>subjects.has(e.act)).reduce((sum,e)=>sum+(e.e-e.s)/60000,0);
 const tasks=(state.backlog||[]).filter(t=>t.campaignId&&(state.campaigns||[]).some(c=>c.id===t.campaignId&&c.active));
 const completed=tasks.filter(t=>t.done&&Number.isFinite(t.completedAt)&&t.completedAt>=start&&t.completedAt<=now);
 const next=tasks.filter(t=>!t.done&&t.scheduledDate&&t.scheduledDate<=addDays(date,1)).slice(0,8);
 return {date,minutes,completed,next,text:['Rituale serale Aurelius — '+date,'Studio registrato: '+dur(minutes)+' (non è una misura della padronanza).','Obiettivi completati oggi: '+(completed.map(t=>t.text).join('; ')||'nessuno registrato'),'Obiettivi aperti entro domani: '+(next.map(t=>t.text).join('; ')||'nessuno assegnato'),'','1. Dove sono rimasto?','2. Quali impegni o modifiche devo considerare domani?','3. Quali idee posso parcheggiare senza iniziarle?','4. Qual è la prima azione concreta di domani?','5. Chiudo il lavoro: nessun nuovo task questa sera.'].join('\n')};
}
