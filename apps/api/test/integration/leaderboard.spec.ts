import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import * as path from 'path';
import { Cohort } from '@/database/entities/cohort.entity';
import { Team, TeamMember, TeamMemberStatus } from '@/database/entities/team.entity';
import { Participant } from '@/database/entities/participant.entity';
import { Stage, Submission } from '@/database/entities/stage.entity';
import { Evaluation } from '@/database/entities/evaluation.entity';
import { LeaderboardService } from '@/modules/leaderboard/leaderboard.service';
import { warmupConfigHash } from '@/common/services/team-workflow';

const url=process.env.ACMP_TEST_DATABASE_URL;
(url?describe:describe.skip)('Stage leaderboards real database',()=>{
 let db:DataSource,admin:DataSource,name:string,service:LeaderboardService,cohort:Cohort,other:Cohort,stage:Stage,warmup:Stage,teams:Team[],evals:Evaluation[],subs:Submission[];
 beforeAll(async()=>{
  const target=new URL(url!);if(!/^\/acmp_regression_[a-z0-9_]+_test$/.test(target.pathname)||!['localhost','127.0.0.1','postgres'].includes(target.hostname))throw Error('Disposable local database required');
  target.pathname='/postgres';admin=await new DataSource({type:'postgres',url:target.toString()}).initialize();name=`acmp_regression_leaderboard_${randomUUID().replace(/-/g,'').slice(0,10)}_test`;await admin.query(`CREATE DATABASE "${name}"`);target.pathname='/'+name;
  db=await new DataSource({type:'postgres',url:target.toString(),entities:[path.join(__dirname,'../../src/database/entities/*.entity.ts')],migrations:[path.join(__dirname,'../../src/database/migrations/*.ts')]}).initialize();await db.runMigrations();
  service=new LeaderboardService(db.getRepository(Team),db.getRepository(Participant),db.getRepository(Evaluation),db.getRepository(Stage),db.getRepository(Cohort),db.getRepository('Vertical') as any,db.getRepository('Brief') as any);
  cohort=await db.getRepository(Cohort).save({name:'Synthetic leaderboard',countries:['GH','NG'],leaderboardConfig:{isPublic:true,showScores:true}});other=await db.getRepository(Cohort).save({name:'Other cohort'});
  stage=await db.getRepository(Stage).save({cohortId:cohort.id,number:3,name:'Submit a proposal',workflowKey:'proposal',requiresAiEvaluation:true,deadline:new Date('2027-04-01')});
  warmup=await db.getRepository(Stage).save({cohortId:cohort.id,number:4,name:'Team warmup',workflowKey:'warmup',requiresAiEvaluation:true,deadline:new Date('2027-04-01')});
  teams=[];evals=[];subs=[];
  for(const [i,score] of [90,90,0,null].entries()){
   const team=await db.getRepository(Team).save({cohortId:cohort.id,name:['Zulu team','Alpha team','Zero score team','Awaiting team'][i],inviteCode:randomUUID()});teams.push(team);
   const person=await db.getRepository(Participant).save({cohortId:cohort.id,participantId:randomUUID(),firstName:'Synthetic',lastName:'Member',country:i===2?'Nigeria':'GH',email:`${randomUUID()}@example.test`});
   await db.getRepository(TeamMember).save({teamId:team.id,participantId:person.id,status:TeamMemberStatus.CONFIRMED});
   const sub=await db.getRepository(Submission).save({teamId:team.id,stageId:stage.id,content:{briefId:null}});subs.push(sub);
   if(score!=null)evals.push(await db.getRepository(Evaluation).save({teamId:team.id,stageId:stage.id,cohortId:cohort.id,finalScore:12,isPublished:false,publishedResult:{teamId:team.id,stageId:stage.id,finalScore:score,publishedAt:'2026-12-29T10:00:00Z',submissionResult:{id:sub.id,version:sub.version}}}));
  }
  await db.getRepository(Team).save({cohortId:cohort.id,name:'Disqualified team',inviteCode:randomUUID(),status:'disqualified' as any});
  await db.getRepository(Team).save({cohortId:other.id,name:'Outside team',inviteCode:randomUUID()});
 },120000);
 afterAll(async()=>{if(db?.isInitialized)await db.destroy();if(admin?.isInitialized){if(name)await admin.query(`DROP DATABASE "${name}"`);await admin.destroy();}});
 it('ranks forming teams using immutable published snapshots, with shared positions and null pending results',async()=>{
  const before=await db.getRepository(Evaluation).find();const board=await service.getLeaderboard({cohortId:cohort.id,stageId:stage.id});
  expect(board.entries.map(e=>[e.rank,e.finalScore])).toEqual([[1,90],[1,90],[3,0],[null,null]]);expect(board.meta.total).toBe(4);expect(board.entries[0].memberCount).toBe(1);
  expect(await db.getRepository(Evaluation).find()).toEqual(before);
 });
 it('search, pagination, country normalization and team-rank lookup preserve correct positions',async()=>{
  const found=await service.getLeaderboard({cohortId:cohort.id,stageId:stage.id,search:'ZERO'});expect(found.entries[0].rank).toBe(3);
  expect((await service.getLeaderboard({cohortId:cohort.id,stageId:stage.id,limit:1,offset:1})).entries[0].rank).toBe(1);
  const nigeria=await service.getLeaderboard({cohortId:cohort.id,stageId:stage.id,country:'NG'});expect(nigeria.entries).toHaveLength(1);expect(nigeria.entries[0].finalScore).toBe(0);
  expect(await service.getTeamRank(cohort.id,teams[2].id,false,stage.id)).toMatchObject({rank:3,totalTeams:3});
 });
 it('keeps overall uncalculated and validates the stage/cohort boundary',async()=>{
  expect((await service.getLeaderboard({cohortId:cohort.id})).meta.rankingState).toBe('overall_pending');
  await expect(service.getLeaderboard({cohortId:other.id,stageId:stage.id},true)).rejects.toThrow('stage');
 });
 it('hides a previous submission version until the matching result is published',async()=>{
  await db.getRepository(Submission).update(subs[0].id,{version:2});
  expect((await service.getLeaderboard({cohortId:cohort.id,stageId:stage.id})).entries.find(e=>e.teamId===teams[0].id)!.rank).toBeNull();
  await db.getRepository(Submission).update(subs[0].id,{version:1});
 });
 it('counts authorised preserved warmup work, but drops it when that credit no longer matches',async()=>{
  const sub=await db.getRepository(Submission).save({teamId:teams[0].id,stageId:warmup.id,content:{briefId:'source-brief'}});
  const credit={correctionId:'correction',sourceBriefId:'source-brief',sourceAssignmentId:'source-assignment',targetBriefId:null,targetAssignmentId:null,submissionId:sub.id,submissionVersion:sub.version,completedAt:new Date().toISOString()};
  await db.getRepository(Team).update(teams[0].id,{warmupCarryover:credit});
  await db.getRepository(Evaluation).save({teamId:teams[0].id,stageId:warmup.id,cohortId:cohort.id,publishedResult:{teamId:teams[0].id,stageId:warmup.id,finalScore:85,warmupContext:{briefId:credit.sourceBriefId,briefAssignmentId:credit.sourceAssignmentId,configHash:warmupConfigHash(warmup)},submissionResult:{id:sub.id,version:sub.version}}});
  expect((await service.getLeaderboard({cohortId:cohort.id,stageId:warmup.id})).entries.find(e=>e.teamId===teams[0].id)!.finalScore).toBe(85);
  await db.getRepository(Team).update(teams[0].id,{warmupCarryover:null});
  expect((await service.getLeaderboard({cohortId:cohort.id,stageId:warmup.id})).entries.find(e=>e.teamId===teams[0].id)!.rank).toBeNull();
 });
});
