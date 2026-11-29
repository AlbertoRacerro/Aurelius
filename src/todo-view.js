import {orderedTasks,PRIORITIES,taskPriority,validImportance} from './todos.js';

// View-only HTML. Optional desires live outside the planning/reminder backlog.
export function renderTodos(state,filter,date,{esc,actOptions,sw,actName}){
 const want=filter==='want',list=want?(state.wants||[]):state.backlog;
 const open=state.backlog.filter(x=>!x.done).length,completed=state.backlog.length-open;
 const shown=orderedTasks(list,want?'all':filter);
 const out=[`<h1>Da fare · ${want?'Voglio':`${open} aperte, ${completed} completate`}</h1>`];
 out.push(`<div class="chips todo-filters" aria-label="Liste personali">
  ${[['open','Devo'],['want','Voglio']].map(([id,label])=>`<button class="chip${(id==='want')===want?' on':''}" data-act="todo-filter" data-filter="${id}" aria-pressed="${(id==='want')===want}">${label}</button>`).join('')}
 </div>`);
 if(want)out.push('<p class="mut small">Idee e desideri senza arretrati, scadenze attive o obbligo di completamento.</p>');
 out.push(`<div class="card todo-add"><h2>Aggiungi a ${want?'Voglio':'Devo'}</h2>
  <label class="small" for="q-text">${want?'Cosa ti piacerebbe fare?':'Cosa devi fare?'}</label>
  <input type="text" id="q-text" maxlength="300" placeholder="Descrivi l’attività" autocomplete="off">
  <div class="todo-fields">
   ${want?'<input type="hidden" id="q-priority" value="P3"><input type="hidden" id="q-importance" value="">':`<label class="small" for="q-priority">Urgenza<select id="q-priority">${PRIORITIES.map(p=>`<option value="${p.id}"${p.id==='P1'?' selected':''}>${p.id} · ${p.label}</option>`).join('')}</select></label>
   <label class="small" for="q-importance">Priorità 1–10 (facoltativa)<input id="q-importance" type="number" inputmode="decimal" min="1" max="10" step="0.5" placeholder="Automatica"></label>`}
   <label class="small" for="q-act">Categoria<select id="q-act">${actOptions('vita')}</select></label>
  </div>
  ${want?'<input id="q-due" type="hidden" value="">':'<label class="small" for="q-due">Scadenza (facoltativa)<input id="q-due" type="date"></label>'}
  <button class="btn pri big" data-act="bl-quick-add" style="margin-top:12px">${want?'+ Aggiungi a Voglio':'+ Aggiungi alla checklist'}</button></div>`);
 if(!want)out.push(`<div class="chips todo-filters" aria-label="Filtra gli impegni">${[['open','Aperte'],['done','Completate'],['all','Tutte']].map(([id,label])=>`<button class="chip${filter===id?' on':''}" data-act="todo-filter" data-filter="${id}" aria-pressed="${filter===id}">${label}</button>`).join('')}</div>`);
 out.push(`<h2>${want?'Voglio':'Devo'} · ${shown.length}</h2>`);
 if(shown.length)out.push(`<div class="card todo-list todo-full">${shown.map(x=>{
  const due=!want&&x.due?`<span class="todo-date${!x.done&&x.due<date?' late':''}">${x.due<date&&!x.done?'Scaduta: ':'Entro: '}${esc(x.due)}</span>`:'';
  const score=!want?`<span class="todo-level todo-level-${esc(taskPriority(x))}">${validImportance(x.importance)?esc(String(x.importance).replace('.',','))+'/10':esc(taskPriority(x))}</span>`:'';
  return `<div class="todo-item${x.done?' is-done':''}" data-todo-id="${esc(x.id)}">
   <label class="todo-main"><input type="checkbox" data-act="bl-toggle" data-id="${esc(x.id)}"${x.done?' checked':''} aria-label="Completata: ${esc(x.text)}">
    <span class="todo-body"><span class="todo-text">${esc(x.text)}</span><span class="todo-meta">${sw(x.act)}${esc(actName(x.act))}${score}${due}${!want&&!x.intent?'<span class="mut small">Da classificare</span>':''}${x.scheduledDate?`<span class="mut small">Piano: ${esc(x.scheduledDate)}</span>`:''}</span></span></label>
   <div class="btns" style="flex-wrap:wrap"><button class="btn sm todo-edit" data-act="bl-edit" data-id="${esc(x.id)}" aria-label="Modifica attività">Modifica</button>
    ${!x.done&&!state.taskFocus&&!state.timer?`<button class="btn sm" data-act="tf-start" data-id="${esc(x.id)}" aria-label="Avvia obiettivo: ${esc(x.text)}">▶</button>`:''}
    ${x.campaignId?'':`<button class="btn sm ghost" data-act="bl-move" data-id="${esc(x.id)}" data-dest="${want?'must':'want'}">Sposta in ${want?'Devo':'Voglio'}</button>`}</div>
   </div>`;
 }).join('')}</div>`);
 else out.push(`<div class="card soft">${want?'Nessun desiderio salvato.':filter==='done'?'Nessuna attività completata.':'Nessuna attività aperta.'}</div>`);
 return out.join('');
}
