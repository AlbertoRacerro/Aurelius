import {test,expect} from '@playwright/test';
test('opt-in remote calendar and tasks update through acknowledged snapshot, with local undo and receipt',async({page})=>{
 const at=new Date('2026-10-21T20:00:00+02:00');await page.clock.install({time:at});
 let base=null,update=null;
 await page.route('**/v1/personal/snapshot',async r=>{base=r.request().postDataJSON();await r.fulfill({json:{received:true,revision:base.snapshot.revision,context_hash:base.context_hash}});});
 await page.route('**/v1/personal/plan',async r=>{await r.fulfill({json:update?{status:'ready',update}:{status:'none'}});});
 await page.route('**/v1/schedule',r=>r.fulfill({json:{count:0}}));
 await page.goto('./#altro');
 await page.evaluate(()=>{
  const s=JSON.parse(localStorage.getItem('aurelius.v2'));s.template=Object.fromEntries(Array.from({length:7},(_,i)=>[i,[]]));s.settings.trackFrom=Date.now();
  s.settings.push={api:'https://push.test',token:'synthetic-device-token-1234567890',device:'fixture-device',at:1};
  localStorage.setItem('aurelius.v2',JSON.stringify(s));localStorage.setItem('aurelius.personal.auth.v1','x'.repeat(32));
 });await page.reload();
 await page.locator('[data-more-section=chat] > summary').click();
 await expect(page.locator('[data-act=remote-plan-toggle]')).not.toBeChecked();
 await expect.poll(()=>base?.snapshot.revision).toBeTruthy();
 await page.locator('[data-act=remote-plan-toggle]').check();
 await expect.poll(()=>base?.snapshot.state.settings.remotePlans===true).toBe(true);
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('aurelius.private.sync.v1')).data_hash)).toBe(base.data_hash);
 const t=base.snapshot.captured_at;
 update={schema:2,update_id:'browser-remote',target_client_id:base.snapshot.client_id,base_revision:base.snapshot.revision,base_data_hash:base.data_hash,base_captured_at:t,generated_at:t,expires_at:t+3600000,plan:{format:'aurelius-plan-patch',version:2,id:'browser-remote',days:[{date:'2026-10-22',expectedBlocks:[],blocks:[{id:'routine',start:'07:20',end:'08:00',act:'routine'},{id:'study',start:'08:00',end:'12:00',act:'atp'}]}]},task_changes:[{id:'new-duty',expected:null,changes:{text:'Remote fixture',act:'atp',priority:'P1',intent:'must',importance:10}}]};
 await page.getByRole('button',{name:'Controlla piano remoto',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('aurelius.v2')).importedPlans)).toContain('browser-remote');
 let state=await page.evaluate(()=>JSON.parse(localStorage.getItem('aurelius.v2')));expect(state.dateOverrides['2026-10-22'][0].start).toBe('07:20');expect(state.backlog[0].id).toBe('new-duty');expect(state.entries).toEqual([]);
 await expect(page.getByRole('button',{name:'Annulla ultimo aggiornamento'})).toBeVisible();
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Annulla ultimo aggiornamento'}).click();
 state=await page.evaluate(()=>JSON.parse(localStorage.getItem('aurelius.v2')));expect(state.dateOverrides['2026-10-22']).toBeUndefined();expect(state.backlog).toEqual([]);expect(state.entries).toEqual([]);expect(state.importedPlans).toContain('browser-remote');
 await expect(page.getByRole('button',{name:'Annulla ultimo aggiornamento'})).toHaveCount(0);
});

test('foreground and reload receive pending plan before exporting a new snapshot',async({page})=>{
 const at=new Date('2026-10-21T20:00:00+02:00');await page.clock.install({time:at});
 let base=null,update=null,events=[];
 await page.route('**/v1/personal/snapshot',async r=>{events.push('snapshot');base=r.request().postDataJSON();await r.fulfill({json:{received:true,revision:base.snapshot.revision,context_hash:base.context_hash}});});
 await page.route('**/v1/personal/plan',async r=>{events.push('plan');await r.fulfill({json:update?{status:'ready',update}:{status:'none'}});});
 await page.route('**/v1/schedule',r=>r.fulfill({json:{count:0}}));
 await page.goto('./#ora');
 await page.evaluate(()=>{
  const s=JSON.parse(localStorage.getItem('aurelius.v2'));s.template=Object.fromEntries(Array.from({length:7},(_,i)=>[i,[]]));s.settings.trackFrom=Date.now();
  s.settings.push={api:'https://push.test',token:'synthetic-device-token-1234567890',device:'fixture-device',at:1};
  s.settings.remotePlans=true;
  localStorage.setItem('aurelius.v2',JSON.stringify(s));localStorage.setItem('aurelius.personal.auth.v1','x'.repeat(32));
 });await page.reload();
 await expect.poll(()=>base?.snapshot.revision).toBeTruthy();
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('aurelius.private.sync.v1')).data_hash)).toBe(base.data_hash);
 const t=base.snapshot.captured_at;
 update={schema:2,update_id:'browser-auto',target_client_id:base.snapshot.client_id,base_revision:base.snapshot.revision,base_data_hash:base.data_hash,base_captured_at:t,generated_at:t,expires_at:t+12*3600000,plan:{format:'aurelius-plan-patch',version:2,id:'browser-auto',days:[{date:'2026-10-22',expectedBlocks:[],blocks:[{id:'study',start:'08:00',end:'12:00',act:'atp'}]}]}};
 events=[];await page.reload();
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('aurelius.v2')).importedPlans)).toContain('browser-auto');
 expect(events[0]).toBe('plan');
 await expect(page.locator('#remote-home-status')).toContainText('Piano aggiornato');
 await expect.poll(()=>base?.snapshot.state.importedPlans.includes('browser-auto')).toBe(true);
});
