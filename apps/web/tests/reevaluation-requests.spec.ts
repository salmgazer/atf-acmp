import { test, expect, type Page, type BrowserContext } from '@playwright/test';
const cohortId='599653e3-5625-4d6b-b700-018259e3bb11', stageId='904492e7-cdbf-4d4c-aebb-425edc4a2610', requestId='9693eb14-b76b-477b-b7e6-8e3dde21d08d', evaluationId='dab1945b-921f-4514-859d-40834ee5a85a';
async function setup(page:Page,context:BrowserContext,portal='staff',lead=true,role='program_manager') {
 const user={id:'test-user',email:'synthetic@example.test',firstName:'Synthetic',role:portal==='participant'?'participant':role,cohortId,participantId:'SYNTHETIC',onboardingComplete:true,mustChangePassword:false,participant:{id:'test-user',cohortId}};
 await context.addCookies([{name:'auth_token',value:'test-token',url:'http://localhost:63781'},{name:'auth_portal',value:portal,url:'http://localhost:63781'}]);
 await page.addInitScript(({user,portal,cohortId})=>{localStorage.setItem('auth_token','test-token');localStorage.setItem('acmp-auth-store',JSON.stringify({state:{user,token:'test-token',portal,isAuthenticated:true},version:0}));localStorage.setItem('acmp-staff-cohort-store',JSON.stringify({state:{globalCohortId:cohortId},version:0}));},{user,portal,cohortId});
 const row={id:requestId,teamId:'test-team',stageId,reason:'Please review our persistence evidence again.',status:'pending',createdAt:'2026-12-22T08:00Z',submissionVersion:1,team:{id:'test-team',name:'Synthetic Review Team'},stage:{id:stageId,number:4,name:'Team warmup'},requester:{id:'test-user',name:'Synthetic Lead'}};
 const writes:Array<{path:string;body:any}>=[],errors:string[]=[];let sent=portal==='staff';page.on('pageerror',e=>errors.push(e.message));
 const stage={id:stageId,cohortId,workflowKey:'warmup',number:4,name:'Team warmup',requiresAiEvaluation:true,isActive:true,deadline:'2040-01-01T23:59Z',requirements:{exerciseUrl:'https://example.test/exercise'}};
 await page.route('**/api/**',async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;let data:any=[];
  if(req.method()!=='GET'){const body=req.postDataJSON();writes.push({path,body});if(path.endsWith('/review')){row.status=body.action==='human_review'?'human_review':'re_enqueued';data={evaluationId};}else{sent=true;data={id:requestId,status:'pending'};}}
  else if(path.endsWith('/auth/me'))data=user;
  else if(path.endsWith('/evaluations/requests')||path.endsWith('/admin/evaluation-requests'))data={data:sent?[row]:[],total:sent?1:0,totalPages:1};
  else if(path.endsWith('/cohorts'))data={data:[{id:cohortId,name:'Synthetic cohort',status:'active'}],total:1};
  else if(path.endsWith('/team-workflow'))data={team:{id:'test-team',name:'Synthetic Review Team',briefId:'brief'},canEdit:lead,steps:['team','problem','proposal','warmup','evaluation','build'].map((key,i)=>({stageId:key==='warmup'?stageId:`stage-${key}`,key,number:i+1,name:key,status:i<3?'completed':i===3?'available':'locked',completed:i<3})),warmup:{status:'submitted'}};
  else if(path.includes('/submissions/my/stage/'))data={id:'submission',teamId:'test-team',stageId,submittedAt:'2026-12-22T08:00Z',status:'submitted',version:1,content:{briefId:'brief',deploymentUrl:'https://example.test/app'},githubUrl:'https://github.com/example/test'};
  else if(path.endsWith('/stages'))data=[stage];
  else if(path.includes('/stages/'))data=stage;
  else if(path.endsWith(`/evaluations/${evaluationId}`))data={id:evaluationId,teamId:'test-team',stageId,team:row.team,stage,scoringRubric:[{id:'data',name:'Server storage',maxScore:3,weight:100}],aiScores:[{criterionId:'data',criterionName:'Server storage',score:1,maxScore:3}],aiOverallScore:33,finalScore:33};
  else if(path.endsWith('/evaluations/my/'+stageId))data=null;
  else if(path.endsWith('/brief-undertaking'))data={required:false};
  else if(path.endsWith('/queue/status'))data={scopes:[],paused:true};
  else if(path.endsWith('/evaluations')||path.endsWith('/evaluations/jobs'))data={data:[],total:0};
  await route.fulfill({json:data});
 });
 return {writes,errors};
}
for(const mobile of [false,true])test(`lead requests a review with a required reason and sees its history ${mobile?'mobile':'desktop'}`,async({page,context})=>{
 if(mobile)await page.setViewportSize({width:390,height:844});const state=await setup(page,context,'participant');
 await page.goto(`/participant/submissions/${stageId}`);await page.getByRole('button',{name:'Request re-evaluation',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Request re-evaluation'});await expect(dialog.getByRole('button',{name:'Send request'})).toBeDisabled();await dialog.getByLabel('Reason (required)').fill('Please review our storage and account separation evidence.');await dialog.getByRole('button',{name:'Send request'}).click();
 await expect(page.getByRole('button',{name:'Review request pending'})).toBeDisabled();await page.getByText('Request history (1)',{exact:true}).click();await expect(page.getByRole('region',{name:'Re-evaluation requests'})).toContainText('persistence evidence');expect(state.writes[0].body.stageId).toBe(stageId);expect(state.errors).toEqual([]);
});
test('ordinary team members can see history but cannot request',async({page,context})=>{await setup(page,context,'participant',false);await page.goto(`/participant/submissions/${stageId}`);await expect(page.getByRole('region',{name:'Re-evaluation requests'})).toBeVisible();await expect(page.getByRole('button',{name:'Request re-evaluation',exact:true})).toHaveCount(0);});
for(const action of ['re_enqueue','human_review'])test(`staff handle the request through ${action}`,async({page,context})=>{
 const state=await setup(page,context);await page.goto('/staff/evaluations/requests');await expect(page.getByText('Please review our persistence evidence again.',{exact:true})).toBeVisible();await page.getByRole('button',{name:action==='re_enqueue'?'Re-enqueue stage':'Review with human scoring',exact:true}).click();
 await expect.poll(()=>state.writes.length).toBe(1);expect(state.writes[0]).toEqual({path:`/api/admin/evaluation-requests/${requestId}/review`,body:{action}});if(action==='human_review')await expect(page).toHaveURL(new RegExp(`/staff/evaluations/${evaluationId}/score`));expect(state.errors).toEqual([]);
});
test('staff can open team-stage history and participant records',async({page,context})=>{await setup(page,context);await page.goto('/staff/evaluations/requests');await expect(page.getByRole('link',{name:'Synthetic Lead'})).toHaveAttribute('href','/staff/participants/test-user');await page.getByRole('button',{name:'Team’s stage request history'}).click();await expect(page.getByLabel('Status',{exact:true})).toHaveValue('');await expect(page.getByRole('button',{name:'Clear team history filter'})).toBeVisible();});
