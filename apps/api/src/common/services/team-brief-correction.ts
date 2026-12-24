import { createHash, randomUUID } from "crypto";
import { DataSource, EntityManager, In } from "typeorm";
import { Team, TeamStatus } from "../../database/entities/team.entity";
import { Brief } from "../../database/entities/brief.entity";
import { Stage, Submission, SubmissionHistory, SubmissionStatus } from "../../database/entities/stage.entity";
import { Evaluation, EvaluationJob, EvaluationJobStatus } from "../../database/entities/evaluation.entity";
import { ParticipantPreference } from "../../database/entities/participant.entity";
import { Cohort } from "../../database/entities/cohort.entity";
import { AuditAction, AuditLog } from "../../database/entities/audit-log.entity";
import { User, Role } from "../../database/entities/user.entity";
import { TeamBriefPreference } from "@acmp/shared";
import { MatchingService } from "../../modules/matching/matching.service";
import { warmupIsPassed } from "./team-workflow";
import { submissionDecisionReleased } from "./evaluation-publication";
import { enqueueBriefCorrectionNotices } from "./brief-correction-notices";

export const PRIVATE_BRIEF_REPAIR = "private-team-briefs-2026-12-24";
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function matcher(m: EntityManager) {
  return new MatchingService({} as any, m.getRepository(Team), m.getRepository(Brief), m.getRepository(Cohort), m.getRepository(ParticipantPreference));
}
async function candidates(m: EntityManager, cohortId: string) {
  return m.getRepository(Team).createQueryBuilder('t').innerJoinAndSelect('t.brief','brief')
    .leftJoinAndSelect('t.cohort','cohort').leftJoinAndSelect('t.members','members').leftJoinAndSelect('members.participant','participant')
    .where("t.cohort_id=:cohortId AND brief.source='team' AND brief.submitted_by_team_id IS DISTINCT FROM t.id",{cohortId})
    .orderBy('t.id','ASC').getMany();
}
async function preview(m: EntityManager, cohortId: string) {
  const teams = await candidates(m, cohortId);
  if (teams.length > 500) throw new Error('Narrow the correction to at most 500 teams');
  const ids=teams.map(t=>t.id);
  const stages = await m.find(Stage,{where:{cohortId},order:{number:'ASC'}});
  const submissions = ids.length ? await m.find(Submission,{where:{teamId:In(ids)},order:{id:'ASC'}}) : [];
  const evaluations = ids.length ? await m.find(Evaluation,{where:{teamId:In(ids)},order:{id:'ASC'}}) : [];
  const plan = await matcher(m).planPartnerReplacements(cohortId, teams);
  const snapshot = digest({teams:teams.map(t=>({id:t.id,briefId:t.briefId,assignmentId:t.briefAssignmentId,status:t.status,registeredAt:t.registeredAt,
      members:t.members.map(x=>[x.id,x.participantId,x.status]).sort()})),
    plan,submissions:submissions.map(s=>[s.id,s.version,s.updatedAt,s.status,digest(s)]),evaluations:evaluations.map(e=>[e.id,e.updatedAt,digest(e)]),
    stages:stages.map(s=>[s.id,s.updatedAt])});
  const results = teams.map(team=>{const match=plan.matches.find(x=>x.teamId===team.id),brief=match&&plan.briefs.find(b=>b.id===match.briefId);
    const reason=plan.excluded.find(x=>x.teamId===team.id)?.reason || 'No suitable partner brief has capacity under the country, ranking, interest and minimum-fit rules';
    return {teamId:team.id,teamName:team.name,previousBriefId:team.briefId,previousBriefTitle:team.brief!.title,
      previousAssignmentId:team.briefAssignmentId,replacementBriefId:brief?.id||null,replacementBriefTitle:brief?.title||null,
      matchScore:match?.score??null,unmatchedReason:match?null:reason};});
  return {teams,stages,submissions,evaluations,plan,snapshot,results};
}

/** Explicit preview/apply operation; never sends or enables notifications. */
export async function correctCrossTeamBriefs(db: DataSource, options: {cohortId:string;actorId:string;apply?:boolean;expectedSnapshot?:string}) {
  return db.transaction('REPEATABLE READ',async m=>{
    if(!options.apply) await m.query('SET TRANSACTION READ ONLY');
    await m.query("SET LOCAL lock_timeout='15s'"); await m.query("SET LOCAL statement_timeout='90s'");
    const actor=await m.findOneBy(User,{id:options.actorId,isActive:true});
    if(!actor||![Role.SUPER_ADMIN,Role.PROGRAM_MANAGER].includes(actor.role)) throw new Error('An active super admin or programme manager must own this correction');
    if(options.apply){
      if(!options.expectedSnapshot)throw new Error('Apply requires the exact reviewed preview snapshot');
      await m.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`matching:${options.cohortId}`]);
      const initial=await candidates(m,options.cohortId),ids=initial.map(t=>t.id).sort();
      await m.query('SELECT id FROM teams WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);
      await m.query('SELECT id FROM evaluation_jobs WHERE team_id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);
      await m.query('SELECT id FROM submissions WHERE team_id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);
      await m.query('SELECT id FROM evaluations WHERE team_id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);
      await m.query('SELECT id FROM briefs WHERE cohort_id=$1 AND deleted_at IS NULL ORDER BY id FOR UPDATE',[options.cohortId]);
    }
    const state=await preview(m,options.cohortId);
    if(options.apply&&state.snapshot!==options.expectedSnapshot)throw new Error('Correction inputs changed; review a fresh preview before applying');
    const warmupStages=state.stages.filter(s=>s.workflowKey==='warmup');
    const warmupSubs=state.submissions.filter(s=>warmupStages.some(st=>st.id===s.stageId));
    const warmupEvals=state.evaluations.filter(e=>warmupStages.some(st=>st.id===e.stageId));
    const warmupBefore=digest([warmupSubs,warmupEvals]);
    let preserved=0;
    let batchId: string | null = null;
    const manifestRows: Array<Record<string, unknown>> = [];
    if(options.apply && state.teams.length){
      batchId = randomUUID();
      const proposal=state.stages.find(s=>s.workflowKey==='proposal');
      if(state.teams.length&&!proposal)throw new Error('Configure the proposal stage before correcting assignments');
      for(const team of state.teams){
        if(!team.briefAssignmentId)throw new Error('An affected team has no assignment identity; investigate before correction');
        const now=new Date(),correctionId=randomUUID();
        const warmupStage=warmupStages[0],warmup=state.submissions.find(s=>s.teamId===team.id&&s.stageId===warmupStage?.id);
        const keepWarmup=!!warmupStage&&warmupIsPassed(warmup,warmupStage,team)&&await submissionDecisionReleased(m,warmupStage,team,warmup);
        const before={team:{briefId:team.briefId,briefAssignmentId:team.briefAssignmentId,status:team.status,briefPreference:team.briefPreference,
          problemChosenAt:team.problemChosenAt,challengeStartedAt:team.challengeStartedAt,warmupCarryover:team.warmupCarryover},
          proposal:state.submissions.find(s=>s.teamId===team.id&&s.stageId===proposal!.id)||null,
          evaluation:state.evaluations.find(e=>e.teamId===team.id&&e.stageId===proposal!.id)||null};
        team.briefCorrection={id:correctionId,repairKey:PRIVATE_BRIEF_REPAIR,sourceBriefId:team.briefId!,sourceAssignmentId:team.briefAssignmentId,
          correctedAt:now.toISOString(),status:'awaiting_assignment',proposalDays:7};
        team.warmupCarryover=keepWarmup?{correctionId,submissionId:warmup!.id,submissionVersion:warmup!.version,sourceBriefId:team.briefId!,
          sourceAssignmentId:team.briefAssignmentId,targetBriefId:null,targetAssignmentId:null,completedAt:warmup!.evaluatedAt!.toISOString()}:null;
        if(keepWarmup)preserved++;
        await m.update(Team,team.id,{briefId:null as any,briefPreference:TeamBriefPreference.PARTNER,problemChosenAt:null,challengeStartedAt:null,
          status:team.status===TeamStatus.DISQUALIFIED?TeamStatus.DISQUALIFIED:TeamStatus.FORMING,briefCorrection:team.briefCorrection,warmupCarryover:team.warmupCarryover});
        const original=before.proposal;
        if(original){
          await m.save(SubmissionHistory,m.create(SubmissionHistory,{submissionId:original.id,version:original.version,content:original.content,fileUrls:original.fileUrls,
            githubUrl:original.githubUrl,videoUrl:original.videoUrl,savedBy:actor.id,savedAt:now}));
          await m.update(Submission,original.id,{status:SubmissionStatus.DRAFT,content:{},fileUrls:[],githubUrl:null as any,videoUrl:null as any,
            submittedAt:null as any,submittedBy:null as any,isLate:false,lateMinutes:0,score:null as any,evaluatedAt:null as any,evaluatedBy:null as any,
            evaluationNotes:null as any,feedback:null as any,approvedAt:null as any,approvedBy:null as any,approvalNotes:null as any,rejectedAt:null as any,
            rejectedBy:null as any,rejectionReason:null as any,version:original.version+1,lastSavedAt:now});
        }else await m.save(Submission,m.create(Submission,{teamId:team.id,stageId:proposal!.id,status:SubmissionStatus.DRAFT,content:{},fileUrls:[],version:1}));
        if(before.evaluation)await m.update(Evaluation,before.evaluation.id,{aiScores:null as any,aiOverallScore:null as any,aiFeedback:null as any,aiStrengths:null as any,
          aiImprovements:null as any,aiEvaluatedAt:null as any,humanScores:null as any,humanOverallScore:null as any,humanFeedback:null as any,
          humanEvaluatedAt:null as any,humanEvaluatorId:null as any,finalScore:null as any,proposalContext:null as any,warmupContext:null as any,evidenceLimitations:null as any,metrics:null as any,scoringRubric:null as any,isPublished:false,publishedAt:null as any,publishedResult:null});
        await m.query(`UPDATE evaluation_jobs SET status='cancelled',error='Brief assignment corrected; the saved work is retained in history',current_step=NULL,updated_at=now()
          WHERE team_id=$1 AND status IN ('pending','processing')`,[team.id]);
        await m.save(AuditLog,m.create(AuditLog,{actorId:actor.id,action:AuditAction.ASSIGNMENT,entityType:'Team',entityId:team.id,entityName:team.name,
          description:'Removed another team’s brief, archived the previous proposal and prepared a partner replacement',before,
          metadata:{repairKey:PRIVATE_BRIEF_REPAIR,correctionId,preservedWarmup:keepWarmup,proposalDays:7}}));
      }
      const matching=matcher(m);
      for(const match of state.plan.matches)await matching.applyPlannedPartnerReplacement(match.teamId,match.briefId,options.cohortId);
      for(const result of state.results.filter(r=>!r.replacementBriefId)){
        const team=await m.findOneByOrFail(Team,{id:result.teamId});
        await enqueueBriefCorrectionNotices(m,team,result.previousBriefTitle,null,null);
      }
      await m.query(`UPDATE briefs b SET teams_count=(SELECT count(*) FROM teams t WHERE t.brief_id=b.id AND t.deleted_at IS NULL AND t.status<>'disqualified'),
        share_with_teams=CASE WHEN b.source='team' THEN false ELSE b.share_with_teams END,updated_at=now()
        WHERE b.cohort_id=$1 AND b.deleted_at IS NULL`,[options.cohortId]);
      await m.query(`UPDATE team_brief_details d SET answers=d.answers-'shareWithTeams' FROM briefs b WHERE b.id=d.brief_id AND b.cohort_id=$1 AND b.source='team' AND d.answers ? 'shareWithTeams'`,[options.cohortId]);
      const afterSubs=warmupSubs.length?await m.find(Submission,{where:{id:In(warmupSubs.map(s=>s.id))},order:{id:'ASC'}}):[];
      const afterEvals=warmupEvals.length?await m.find(Evaluation,{where:{id:In(warmupEvals.map(e=>e.id))},order:{id:'ASC'}}):[];
      if(digest([afterSubs,afterEvals])!==warmupBefore)throw new Error('Warmup data changed during correction; transaction rolled back');
      for(const result of state.results){
        const current=await m.findOneByOrFail(Team,{id:result.teamId});
        if(current.briefId!==(result.replacementBriefId||null))throw new Error('Replacement verification failed');
        const proposalNow = await m.findOneByOrFail(Submission, { teamId: current.id, stageId: proposal!.id });
        const clocks = await m.query('SELECT started_at,due_at FROM team_stage_timings WHERE team_id=$1 AND stage_id=$2 AND context_brief_id=$3 AND deleted_at IS NULL', [current.id, proposal!.id, current.briefId || null]);
        manifestRows.push({ teamId:current.id, correctionId:current.briefCorrection!.id, briefId:current.briefId || null, assignmentId:current.briefAssignmentId,
          proposalId:proposalNow.id, proposalVersion:proposalNow.version, dueAt:clocks[0]?.due_at?.toISOString() || null });
        await m.save(AuditLog,m.create(AuditLog,{actorId:actor.id,action:AuditAction.UPDATE,entityType:'Team',entityId:current.id,
          description:current.briefId?'Verified replacement partner brief and fresh seven-day proposal window':'No suitable partner brief; staff review required',
          after:{briefId:current.briefId,briefAssignmentId:current.briefAssignmentId,briefCorrection:current.briefCorrection,warmupCarryover:current.warmupCarryover},
          metadata:{repairKey:PRIVATE_BRIEF_REPAIR,correctionId:current.briefCorrection!.id,unmatchedReason:result.unmatchedReason}}));
      }
      await m.save(AuditLog, m.create(AuditLog, {actorId:actor.id, action:AuditAction.BULK_ACTION, entityType:'BriefCorrectionBatch', entityId:batchId!,
        description:'Verified private-brief correction; delivery remains disabled pending explicit release',
        after:{cohortId:options.cohortId, rows:manifestRows, warmupSubmissionIds:warmupSubs.map(s=>s.id), warmupEvaluationIds:warmupEvals.map(e=>e.id), warmupHash:warmupBefore},
        metadata:{repairKey:PRIVATE_BRIEF_REPAIR, snapshot:state.snapshot, affected:state.teams.length, preserved}}));
    }
    return {batchId,repairKey:PRIVATE_BRIEF_REPAIR,applied:!!options.apply,snapshot:state.snapshot,cohortId:options.cohortId,
      affected:state.teams.length,matched:state.plan.matches.length,unmatched:state.results.filter(r=>!r.replacementBriefId).length,
      warmupsPreserved:options.apply?preserved:null,notificationsEnabled:false,results:state.results.map(row=>({...row,...manifestRows.find(item=>item.teamId===row.teamId)}))};
  });
}
