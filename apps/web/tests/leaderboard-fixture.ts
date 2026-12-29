import { expect, type Page, type BrowserContext } from '@playwright/test';
export const cohortId='leaderboard-cohort',otherId='other-cohort',teamId='team-orbit',participantId='participant';
export async function setupLeaderboard(page:Page,context:BrowserContext,options:{staff?:boolean;privateBoard?:boolean;showScores?:boolean;pendingMembership?:boolean;error?:boolean}={}){
 const user={id:participantId,participantId,cohortId,cohort:{countries:['GH','NG']},email:'synthetic@example.test',firstName:'Synthetic',role:options.staff?'program_manager':'participant',onboardingComplete:true,mustChangePassword:false,country:'Ghana'};
 const team={id:teamId,name:'Team Orbit',cohortId,competitionCountry:'Nigeria',members:[{participantId,status:options.pendingMembership?'pending':'confirmed'}]};
 const requests:URL[]=[],errors:string[]=[],writes:string[]=[];
 let failure=options.error;
 await context.addCookies([{name:'auth_token',value:'present',url:'http://localhost:63781'},{name:'auth_portal',value:options.staff?'staff':'participant',url:'http://localhost:63781'}]);
 await page.addInitScript(({user,cohortId,staff})=>{localStorage.setItem('auth_token','synthetic');localStorage.setItem('acmp-auth-store',JSON.stringify({state:{user,token:'synthetic',portal:staff?'staff':'participant',isAuthenticated:true},version:0}));localStorage.setItem('acmp-staff-cohort-store',JSON.stringify({state:{globalCohortId:cohortId},version:0}));},{user,cohortId,staff:options.staff});
 page.on('pageerror',e=>errors.push(e.message));await page.routeWebSocket(/socket\.io/,s=>s.close());await page.route('**/*onesignal*',r=>r.abort());
 await page.route('**/api/**',async r=>{
  const url=new URL(r.request().url()),path=url.pathname.replace(/^\/api/,'');requests.push(url);if(r.request().method()!=='GET')writes.push(path);
  let data:any=[];
  if(path==='/auth/me'||path==='/participants/me')data=user;
  else if(path==='/cohorts')data={data:[{id:cohortId,name:'AI Challenge',status:'active'},{id:otherId,name:'Archived cohort',status:'archived'}],meta:{total:2,totalPages:1}};
  else if(path===`/teams/my/${participantId}`)data=team;
  else if(path.startsWith('/briefs/verticals/'))data=[{id:'health',name:'Health'}];
  else if(path.startsWith('/leaderboard/team/'))data={country:'Nigeria',rank:url.searchParams.get('stageId')==='build'?null:url.searchParams.get('country')?2:21,totalTeams:url.searchParams.get('country')?12:22,finalScore:options.showScores===false?null:78,resultStatus:url.searchParams.get('stageId')==='build'?'awaiting_result':'ranked'};
  else if(path.includes('/leaderboard/config/'))data={isPublic:true,showScores:true,contributingStageIds:[]};
  else if(path==='/admin/leaderboard/export')return r.fulfill({contentType:'text/csv',body:'Position,Team,Score\n1,Zulu team,90\n1,Alpha team,90'});
  else if(path==='/leaderboard'||path==='/admin/leaderboard'){
   if(failure)return r.fulfill({status:503,json:{message:'Unavailable'}});
   const cohort=url.searchParams.get('cohortId')||cohortId,stage=url.searchParams.get('stageId'),country=url.searchParams.get('country'),search=url.searchParams.get('search')?.toLowerCase(),offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||20);
   let rows=Array.from({length:23},(_,i)=>({teamId:i===20?teamId:'team-'+i,teamName:i===20?'Team Orbit':i===0?'Zulu team':i===1?'Alpha team':'Challenge Team '+i,country:i%2?'Nigeria':'Ghana',verticalId:'health',verticalName:'Health',memberCount:3,rank:i===22||stage==='build'?null:i===1?1:i+1,finalScore:options.showScores===false||i===22||stage==='build'?null:i<2?90:95-i,resultStatus:i===22||stage==='build'?'awaiting_result':'ranked',stageScores:[],evaluatedAt:null}));
   if(country)rows=rows.filter(e=>e.country===country).map((e,i)=>({...e,rank:e.rank==null?null:i+1}));
   if(search)rows=rows.filter(e=>e.teamName.toLowerCase().includes(search));
   data={entries:stage&&!options.privateBoard?rows.slice(offset,offset+limit):[],stages:[{id:'proposal',name:'Submit a proposal',number:3},{id:'warmup',name:'Team warmup',number:4},{id:'build',name:'Build and submit',number:6}],countries:['Ghana','Nigeria','Kenya'],meta:{cohortId:cohort,cohortName:'AI Challenge',isPublic:!options.privateBoard,showScores:options.showScores!==false,rankingState:stage?'stage':'overall_pending',total:stage?rows.length:0,totalTeams:country?12:23,rankedTeams:stage==='build'?0:country?12:22,limit,offset}};
  }else if(path.includes('notifications'))data={unread:0};
  return r.fulfill({json:data});
 });
 await page.goto(options.staff?'/staff/leaderboard':'/participant/leaderboard');
 await expect(page.getByRole('heading',{name:'Leaderboard',exact:true})).toBeVisible();
 return {requests,errors,writes,recover:()=>{failure=false;}};
}
