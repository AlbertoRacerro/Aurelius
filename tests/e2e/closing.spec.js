import {test,expect} from '@playwright/test';
test('morning card follows actual local schedule; evening view stays local and accepts only direct chat links',async({page})=>{
 const start=new Date('2026-10-19T07:25:00+02:00');await page.clock.install({time:new Date(start.getTime()-60000)});await page.clock.pauseAt(start);await page.goto('./');
 await page.evaluate(()=>{const s=JSON.parse(localStorage.getItem('aurelius.v2'));s.dateOverrides['2026-10-19']=[{id:'morning',act:'routine',start:'07:20',end:'07:30',note:'Routine fixture'}];s.settings.trackFrom=Date.now();localStorage.setItem('aurelius.v2',JSON.stringify(s));});await page.reload();
 await expect(page.locator('.morning-routine')).toContainText('07:20–07:30');await expect(page.locator('.morning-routine')).not.toContainText('06:00');
 await page.locator('#nav [data-tab=altro]').click();await page.locator('[data-more-section=chat] > summary').click();await page.locator('#closing-chat-url').fill('https://chatgpt.com/c/fixture-chat');await page.getByRole('button',{name:'Salva collegamento'}).click();
 await page.locator('[data-more-section=rituals] > summary').click();await page.getByRole('link',{name:'Chiusura serale'}).click();await expect(page.getByRole('heading',{name:'Chiusura della giornata'})).toBeVisible();await expect(page.getByRole('link',{name:'Apri la chat',exact:true})).toHaveAttribute('href','https://chatgpt.com/c/fixture-chat');await expect(page.locator('#closing-text')).toHaveValue(/Rituale serale Aurelius/);
 expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('aurelius.v2')).entries)).toEqual([]);
 await page.reload();await expect(page.getByRole('link',{name:'Apri la chat',exact:true})).toBeVisible();
});
