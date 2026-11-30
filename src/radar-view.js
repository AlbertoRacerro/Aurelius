import {radarStatus} from './radar.js';
const labels={official:'Annuncio o rilascio ufficiale',independent:'Verifica indipendente','author-claim':'Risultato dichiarato dagli autori'};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const when=t=>new Intl.DateTimeFormat('it-IT',{timeZone:'Europe/Rome',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(t));
export function renderRadar(result,now=Date.now(),open=false,quiet=false){
 const d=result?.doc,status=radarStatus(result,now),items=(d?.items||[]).slice().sort((a,b)=>Date.parse(b.observed_at)-Date.parse(a.observed_at)||a.id.localeCompare(b.id));
 return `<section class="card radar-card"><h2>Radar tecnologico</h2><p class="small radar-status">${esc(status.label)}</p>${d?.last_success_at?`<p class="mut small">Ultimo controllo riuscito: ${esc(when(d.last_success_at))}</p>`:''}
 <p class="small mut">Non perdere tempo a cercare ogni novità. Il radar se ne occupa. Respira e torna al lavoro.</p>
 ${items.length&&!quiet?`<details class="radar-details"${open?' open':''}><summary>Ultime notizie (${items.length})</summary>
 ${items.map(x=>`<article class="radar-item"><h3>${esc(x.title)}</h3><p class="mut small">${esc(x.event_date)} · ${esc(labels[x.evidence])} · rilevata ${esc(when(x.observed_at))}</p><p>${esc(x.summary)}</p><p class="small"><b>Utilità:</b> ${esc(x.why)}</p><p class="small"><b>Limiti:</b> ${esc(x.limits)}</p><p class="small"><b>Test minimo:</b> ${esc(x.test)}</p><ul class="small">${x.sources.map(s=>`<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')}</ul></article>`).join('')}</details>`:''}
 ${quiet&&items.length?'<p class="mut small">Le notizie restano disponibili fuori dal rituale di chiusura.</p>':''}</section>`;
}
