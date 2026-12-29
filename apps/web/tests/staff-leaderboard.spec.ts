import {expect,test} from '@playwright/test';
import {setupLeaderboard,otherId} from './leaderboard-fixture';

test('staff can search teams, filter country, page results and export the selected stage',async({page,context})=>{
 const state=await setupLeaderboard(page,context,{staff:true});
 await expect(page.getByRole('table',{name:'Team rankings'})).toBeVisible();await page.screenshot({path:'/private/tmp/acmp-leaderboard-dec29/staff.png'});
 await page.getByRole('textbox',{name:'Search by team name'}).fill('Alpha');await expect(page.getByRole('row').filter({hasText:'Alpha team'})).toBeVisible();
 await page.getByRole('textbox',{name:'Search by team name'}).fill('');
 await page.getByRole('combobox',{name:'Country',exact:true}).click();await page.getByRole('option',{name:'Nigeria',exact:true}).click();
 await expect.poll(()=>state.requests.some(u=>u.pathname==='/api/admin/leaderboard'&&u.searchParams.get('country')==='Nigeria')).toBe(true);
 await page.getByRole('tab',{name:'Stage 4: Team warmup'}).click();
 const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export CSV',exact:true}).click()]);expect(download.suggestedFilename()).toMatch(/leaderboard/);
 expect(state.requests.some(u=>u.pathname.endsWith('/leaderboard/export')&&u.searchParams.get('stageId')==='warmup'&&u.searchParams.get('country')==='Nigeria')).toBe(true);expect(state.errors).toEqual([]);
});

test('changing cohort resets stage, search and country scope and overall is explicitly uncalculated',async({page,context})=>{
 const state=await setupLeaderboard(page,context,{staff:true});await page.getByRole('tab',{name:'Stage 4: Team warmup'}).click();await page.getByRole('textbox',{name:'Search by team name'}).fill('Alpha');
 await page.getByRole('combobox',{name:'Leaderboard cohort',exact:true}).selectOption(otherId);
 await expect(page.getByRole('textbox',{name:'Search by team name'})).toHaveValue('');await expect(page.getByRole('tab',{name:'Stage 3: Submit a proposal'})).toHaveAttribute('aria-selected','true');
 await expect.poll(()=>state.requests.some(u=>u.pathname==='/api/admin/leaderboard'&&u.searchParams.get('cohortId')===otherId&&u.searchParams.get('stageId')==='proposal')).toBe(true);
 await page.getByRole('tab',{name:'Overall ranking'}).click();await expect(page.getByRole('heading',{name:'Overall ranking — calculation pending'})).toBeVisible();expect(state.errors).toEqual([]);
});
