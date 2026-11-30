import {test,expect} from '@playwright/test';
const start=new Date('2026-10-19T08:00:00+02:00');
test('private campaign file creates visible mission and schedules objective, then rolls incomplete work to the next day',async({page})=>{
 await page.clock.install({time:new Date(start.getTime()-60000)});await page.clock.pauseAt(start);await page.goto('./');
 await page.evaluate(()=>{const s=JSON.parse(localStorage.getItem('aurelius.v2'));for(let i=0;i<7;i++)s.template[i]=[];s.settings.trackFrom=Date.now();localStorage.setItem('aurelius.v2',JSON.stringify(s));});await page.reload();
 const p={format:'aurelius-plan-patch',version:2,id:'browser-campaign-fixture',
 campaigns:[{expectedRevision:null,campaign:{id:'campaign',act:'atp',title:'Exam fixture',why:'Example',planThrough:'2026-10-20',active:true,autoPlan:true,revision:1,milestones:[{id:'m1',kind:'first-pass',label:'First pass',date:'2026-10-20'}]}}],
 objectives:[{id:'objective',act:'atp',text:'Theory fixture',campaignId:'campaign',stage:'coverage',criterion:'Consigli: Compare <b>two models</b> and their assumptions.\nCompleta quando: Explain the verified concept',estimatedMinutes:60,estimateMin:45,estimateMax:90,scheduledDate:null,due:'2026-10-20',prerequisites:[],lockedDate:false}],
 days:[{date:'2026-10-19',expectedBlocks:[],blocks:[{id:'slot1',start:'09:00',end:'11:00',act:'atp'}]},{date:'2026-10-20',expectedBlocks:[],blocks:[{id:'slot2',start:'09:00',end:'11:00',act:'atp'}]}]};
 await page.locator('#nav [data-tab=altro]').click();page.once('dialog',d=>d.accept());await page.locator('#f-plan').setInputFiles({name:'plan.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(p))});
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('aurelius.v2')).backlog[0]?.scheduledDate)).toBe('2026-10-19');
 await page.locator('#nav [data-tab=ora]').click();await expect(page.locator('.campaign-home')).toContainText('Exam fixture');await expect(page.locator('.campaign-capacity')).toContainText('Margine teorico: 3h');
 await expect(page.locator('.home-checklist')).toContainText('Theory fixture');
 await expect(page.getByRole('button',{name:'Avvia obiettivo: Theory fixture'})).toBeVisible();
 await page.getByRole('button',{name:'Consigli di studio',exact:true}).click();
 const advice=page.getByRole('dialog');
 await expect(advice).toBeVisible();
 await expect(advice).toContainText('Theory fixture');
 await expect(advice).toContainText('Compare <b>two models</b> and their assumptions.');
 await expect(advice).toContainText('Explain the verified concept');
 await expect(advice.locator('b').filter({hasText:'two models'})).toHaveCount(0);
 await advice.getByRole('button',{name:'Chiudi',exact:true}).click();
 await expect(advice).toHaveCount(0);
 expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('aurelius.v2')).backlog[0].done)).toBe(false);
 await page.clock.fastForward(24*60*60*1000);await page.reload();
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('aurelius.v2')).backlog[0]?.scheduledDate)).toBe('2026-10-20');
 expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('aurelius.v2')).entries)).toEqual([]);
 await expect(page.locator('.home-checklist')).toContainText('Theory fixture');
});
