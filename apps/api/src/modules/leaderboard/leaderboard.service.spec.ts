import { LeaderboardService } from './leaderboard.service';
import { Submission } from '@/database/entities/stage.entity';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LeaderboardQueryDto } from './dto/leaderboard.dto';

function setup() {
  const teams = ['z','a','b','c','pending'].map(id => ({ id, name: id === 'a' ? 'Zulu' : id === 'z' ? 'Alpha' : id, cohortId:'cohort', status:'forming', briefId:'brief', briefAssignmentId:'assignment', brief:{verticalId:'health',vertical:{name:'Health'}} }));
  const state = { teams, cohort: { id:'cohort',name:'Cohort',countries:['GH','NG'],leaderboardConfig:{isPublic:true,showScores:true} },
    stages: [{id:'proposal',name:'Submit a proposal',number:3,workflowKey:'proposal',requiresAiEvaluation:true},{id:'warmup',name:'Team warmup',number:4,workflowKey:'warmup',requiresAiEvaluation:true}],
    submissions: teams.map(t => ({ id:'s-'+t.id,teamId:t.id,stageId:'proposal',version:1,content:{briefId:'brief'} })),
    evaluations: teams.slice(0,4).map((t,i) => ({ id:'e-'+t.id,teamId:t.id,stageId:'proposal',cohortId:'cohort',isPublished:false,finalScore:1,
      publishedResult:{ teamId:t.id,stageId:'proposal',finalScore:i<2?'90.00':i===2?80:0,publishedAt:'2026-12-20T10:00:00Z',proposalContext:{briefId:'brief',briefAssignmentId:'assignment'},submissionResult:{id:'s-'+t.id,version:1} } } as any)),
  };
  const query=(getMany:()=>any[])=>{const q:any={};for(const k of ['select','addSelect','where','andWhere','leftJoinAndSelect','innerJoin','groupBy','addGroupBy','orderBy'])q[k]=jest.fn(()=>q);q.getMany=jest.fn(async()=>getMany());q.getRawMany=q.getMany;return q;};
  const teamRepo:any={createQueryBuilder:()=>query(()=>state.teams),manager:{createQueryBuilder:(entity:any)=>{expect(entity).toBe(Submission);return query(()=>state.submissions);}}};
  const participants:any={createQueryBuilder:()=>query(()=>state.teams.map(t=>({teamId:t.id,country:'GH',count:'3'})))};
  const evaluations:any={createQueryBuilder:()=>query(()=>state.evaluations)};
  const service=new LeaderboardService(teamRepo,participants,evaluations,{find:async()=>state.stages} as any,{findOne:async()=>state.cohort} as any,{} as any,{} as any);
  return {service,state};
}

describe('Published stage leaderboards',()=>{
  it('includes forming teams, ranks equal published scores jointly, and never turns missing results into zero',async()=>{
    const {service}=setup();const board=await service.getLeaderboard({cohortId:'cohort',stageId:'proposal'});
    expect(board.entries.map(e=>[e.teamId,e.rank,e.finalScore])).toEqual([['a',1,90],['z',1,90],['b',3,80],['c',4,0],['pending',null,null]]);
    expect(board.entries[0].teamName).toBe('Zulu');expect(board.meta.rankedTeams).toBe(4);
    expect(board.entries[4].resultStatus).toBe('awaiting_result');
  });
  it('keeps shared ranks across pages and when searching by team name',async()=>{
    const {service}=setup();expect((await service.getLeaderboard({cohortId:'cohort',stageId:'proposal',offset:1,limit:1})).entries[0].rank).toBe(1);
    const board=await service.getLeaderboard({cohortId:'cohort',stageId:'proposal',search:'B'});expect(board.entries).toHaveLength(1);expect(board.entries[0].rank).toBe(3);
  });
  it('uses the immutable publication while human amendments remain unpublished, then updates on republishing',async()=>{
    const {service,state}=setup();state.evaluations[0].finalScore=12;expect((await service.getLeaderboard({cohortId:'cohort',stageId:'proposal'})).entries.find(e=>e.teamId==='z')!.finalScore).toBe(90);
    state.evaluations[0].publishedResult.finalScore=70;expect((await service.getLeaderboard({cohortId:'cohort',stageId:'proposal'})).entries.find(e=>e.teamId==='z')!.rank).toBe(3);
  });
  it('excludes unpublished, replaced-brief, resubmitted and malformed results from ranking',async()=>{
    const {service,state}=setup();state.evaluations[0].publishedResult=null;state.evaluations[1].publishedResult.proposalContext.briefAssignmentId='old';state.submissions[2].version=2;state.evaluations[3].publishedResult.finalScore='not a score';
    const board=await service.getLeaderboard({cohortId:'cohort',stageId:'proposal'});expect(board.meta.rankedTeams).toBe(0);expect(board.entries.every(e=>e.rank===null&&e.finalScore===null)).toBe(true);
  });
  it('shows other stages without borrowing a score from a different stage',async()=>{
    const {service}=setup();const board=await service.getLeaderboard({cohortId:'cohort',stageId:'warmup'});expect(board.entries.every(e=>e.rank===null)).toBe(true);expect(board.stages.map(s=>s.number)).toEqual([3,4]);
  });
  it('does not invent an overall average or certificate rank from old stage weight settings',async()=>{
    const {service}=setup();const board=await service.getLeaderboard({cohortId:'cohort'});expect(board.meta.rankingState).toBe('overall_pending');expect(board.entries).toEqual([]);expect((await service.getTeamRank('cohort','z')).rank).toBeNull();
  });
  it('never exposes scores on a ranks-only board or results on a private board',async()=>{
    const {service,state}=setup();state.cohort.leaderboardConfig.showScores=false;
    const board=await service.getLeaderboard({cohortId:'cohort',stageId:'proposal'});expect(board.entries[0].rank).toBe(1);expect(board.entries.every(e=>e.finalScore===null&&e.stageScores.every(s=>s.score===null))).toBe(true);
    state.cohort.leaderboardConfig.isPublic=false;expect((await service.getLeaderboard({cohortId:'cohort',stageId:'proposal'})).entries).toEqual([]);expect((await service.getTeamRank('cohort','z',false,'proposal')).rank).toBeNull();
    expect((await service.getLeaderboard({cohortId:'cohort',stageId:'proposal'},true)).entries[0].finalScore).toBe(90);
  });
  it('uses the competition country rather than member nationality for country standings',async()=>{
    const {service,state}=setup();Object.assign(state.teams[0],{competitionCountry:'Nigeria'});
    const nigeria=await service.getLeaderboard({cohortId:'cohort',stageId:'proposal',country:'NG'});
    expect(nigeria.entries.map(e=>e.teamId)).toEqual(['z']);expect(nigeria.entries[0].rank).toBe(1);
    const ghana=await service.getLeaderboard({cohortId:'cohort',stageId:'proposal',country:'GH'});
    expect(ghana.entries.some(e=>e.teamId==='z')).toBe(false);
    expect(await service.getTeamRank('cohort','z',false,'proposal',{country:'Nigeria'})).toMatchObject({country:'Nigeria',rank:1,totalTeams:1});
  });
  it('does not expose evaluation implementation details in participant stage labels',async()=>{
    const {service,state}=setup();state.stages[0].name='AI evaluation';
    const publicBoard=await service.getLeaderboard({cohortId:'cohort',stageId:'proposal'});
    expect(publicBoard.stages[0].name).toBe('evaluation');expect(publicBoard.entries[0].stageScores[0].stageName).toBe('evaluation');
    expect(JSON.stringify(publicBoard)).not.toContain('aiScores');
    expect((await service.getLeaderboard({cohortId:'cohort',stageId:'proposal'},true)).stages[0].name).toBe('AI evaluation');
  });
  it('returns a team’s stage rank even when it is outside the visible page',async()=>{
    const {service}=setup();expect(await service.getTeamRank('cohort','b',false,'proposal')).toMatchObject({rank:3,totalTeams:4,finalScore:80});
  });
  it('exports every matching record with shared ranks and explicit pending values',async()=>{
    const {service}=setup();const rows=await service.exportLeaderboard({cohortId:'cohort',stageId:'proposal',limit:1,offset:2});expect(rows).toHaveLength(5);expect(rows[0].rank).toBe(1);expect(rows[4].finalScore).toBe('Awaiting published result');
  });
  it('rejects stages outside this cohort and malformed query filters',async()=>{
    const {service}=setup();await expect(service.getLeaderboard({cohortId:'cohort',stageId:'outside'})).rejects.toThrow('stage');
    for(const input of [{cohortId:'bad'},{cohortId:'599653e3-5625-4d6b-b700-018259e3bb11',search:[]},{cohortId:'599653e3-5625-4d6b-b700-018259e3bb11',limit:101}])expect((await validate(plainToInstance(LeaderboardQueryDto,input))).length).toBeGreaterThan(0);
  });
});
