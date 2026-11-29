import {test,expect} from '@playwright/test';
test('urgent radar stays below real priorities, starts collapsed, retains content on fetch failure and never refreshes manually',async({page})=>{
 const at=new Date('2026-10-21T11:00:00Z');await page.clock.install({time:at});let fail=false;
 const iso=at.toISOString(),item={id:'fixture-release-v1',title:'Synthetic release',event_date:'2026-10-21',observed_at:iso,category:'inference',evidence:'official',summary:'Synthetic fixture only',why:'Example',limits:'No independent benchmark',test:'Run one fixture',sources:[{title:'Synthetic primary',url:'https://example.test/release',kind:'primary'}]};
 const feed={schema:1,status:'ok',last_attempt_at:iso,last_success_at:iso,new_ids:[item.id],items:[item]};
 await page.route('**/radar/feed.json',r=>fail?r.fulfill({status:503,body:'unavailable'}):r.fulfill({json:feed}));
 await page.goto('./#ora');await expect(page.locator('.radar-status')).toContainText('1 novità');
 const top=await page.locator('#radar-home').evaluate(el=>el.getBoundingClientRect().top);const checklist=await page.locator('.home-checklist').evaluate(el=>el.getBoundingClientRect().bottom);expect(top).toBeGreaterThan(checklist);
 await expect(page.locator('.radar-details')).not.toHaveAttribute('open','');await page.getByText('Ultime notizie (1)',{exact:true}).click();
 await expect(page.getByRole('heading',{name:'Synthetic release'})).toBeVisible();await expect(page.locator('.radar-item a')).toHaveAttribute('href','https://example.test/release');
 fail=true;await page.reload();await expect(page.locator('.radar-status')).toContainText('non verificabile');await page.getByText('Ultime notizie (1)',{exact:true}).click();await expect(page.getByRole('heading',{name:'Synthetic release'})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
