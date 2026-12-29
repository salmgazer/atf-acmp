import {expect,test} from '@playwright/test';
import {setupLeaderboard,cohortId} from './leaderboard-fixture';

test('shows stage standings with shared positions, own rank beyond page one and a pending result placeholder',async({page,context})=>{
 const state=await setupLeaderboard(page,context);
 const card=page.getByRole('region',{name:'Your team’s stage standing'});await expect(card).toContainText('#21');
 const table=page.getByRole('table',{name:'Team rankings'});await expect(table.getByRole('cell',{name:'Position 1',exact:true})).toHaveCount(2);
 await page.getByRole('button',{name:'Next standings page'}).click();await expect(table.getByText('Your team',{exact:true})).toBeVisible();await expect(page.getByText('21–23 of 23')).toBeVisible();
 await expect(table.getByText('Awaiting published result',{exact:true})).toBeVisible();
 await page.getByRole('tab',{name:'Stage 4: Team warmup'}).click();await expect(page.getByRole('heading',{name:'Team warmup standings'})).toBeVisible();
 await page.getByRole('tab',{name:'Stage 6: Build and submit'}).click();await expect(card).toContainText('Awaiting published result');
 await page.getByRole('tab',{name:'Overall ranking'}).click();await expect(page.getByRole('heading',{name:'Overall ranking — calculation pending'})).toBeVisible();await expect(page.getByRole('table',{name:'Team rankings'})).toHaveCount(0);
 expect(state.requests.filter(u=>u.pathname.endsWith('/leaderboard')).every(u=>u.searchParams.get('cohortId')===cohortId)).toBe(true);expect(state.errors).toEqual([]);expect(state.writes).toEqual([]);
});

test('My team’s country uses the team competition country and shows its country position',async({page,context})=>{
 const state=await setupLeaderboard(page,context);const card=page.getByRole('region',{name:'Your team’s stage standing'});await expect(card).toContainText('#21');
 await expect(page.getByRole('combobox',{name:'Country',exact:true})).toHaveCount(0);
 const button=page.getByRole('button',{name:'My team’s country',exact:true});await expect(button).toBeEnabled();await button.click();
 await expect(card).toContainText('#2');await expect(card).toContainText('in Nigeria');await expect(page.getByRole('button',{name:'My team’s country · Nigeria'})).toHaveAttribute('aria-pressed','true');
 await page.getByRole('button',{name:'My team’s country · Nigeria'}).click();await expect(card).toContainText('#21');
 expect(state.requests.some(u=>u.pathname.includes('/leaderboard/team/')&&u.searchParams.get('country')==='Nigeria')).toBe(true);expect(state.errors).toEqual([]);
});

test('private standings stay private and make no team-rank requests',async({page,context})=>{
 const state=await setupLeaderboard(page,context,{privateBoard:true});await expect(page.getByRole('heading',{name:'Standings haven’t been published'})).toBeVisible();await expect(page.getByRole('table')).toHaveCount(0);expect(state.requests.some(u=>u.pathname.includes('/leaderboard/team/'))).toBe(false);
});

test('ranks-only mobile standings hide scores and pending membership is not highlighted',async({page,context})=>{
 await page.setViewportSize({width:320,height:740});const state=await setupLeaderboard(page,context,{showScores:false,pendingMembership:true});
 const table=page.getByRole('table',{name:'Team rankings'});await expect(table).toBeVisible();await expect(table.getByRole('columnheader',{name:'Score',exact:true})).toHaveCount(0);await expect(page.getByRole('region',{name:'Your team’s stage standing'})).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await page.screenshot({path:'/private/tmp/acmp-leaderboard-dec29/participant-mobile.png'});expect(state.errors).toEqual([]);
});

test('tabs support keyboard navigation and failures provide a retry',async({page,context})=>{
 const state=await setupLeaderboard(page,context,{error:true});await expect(page.getByRole('alert').filter({hasText:'Could not load the leaderboard'})).toBeVisible({timeout:15000});state.recover();await page.getByRole('button',{name:'Try again',exact:true}).click();
 const tab=page.getByRole('tab',{name:'Stage 3: Submit a proposal'});await tab.focus();await tab.press('ArrowRight');await expect(page.getByRole('tab',{name:'Stage 4: Team warmup'})).toHaveAttribute('aria-selected','true');expect(state.errors).toEqual([]);
});
