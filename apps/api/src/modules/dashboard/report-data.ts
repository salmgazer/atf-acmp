import { mentorConnectionCounts } from '@/common/services/mentor-capacity';
import { resolveCohortTeamDeadlines } from '@/common/services/cohort-team-deadlines';
import { EntityManager, In, ObjectLiteral } from 'typeorm';
import { BriefEvent } from '@/database/entities/brief-event.entity';
import { EvaluationQueueControl } from '@/database/entities/evaluation-queue-control.entity';
import { Cohort } from '@/database/entities/cohort.entity';
import { Participant } from '@/database/entities/participant.entity';
import { Team, TeamMember } from '@/database/entities/team.entity';
import { Brief } from '@/database/entities/brief.entity';
import { Organization } from '@/database/entities/organization.entity';
import { Stage, Submission, TeamStageTiming } from '@/database/entities/stage.entity';
import { Evaluation, EvaluationJob } from '@/database/entities/evaluation.entity';
import { Mentor, MentorAssignment, MentorClaim, MentorPayment, ScheduledSession } from '@/database/entities/mentor.entity';
import { Vertical } from '@/database/entities/vertical.entity';
import { StageExtensionRequest } from '@/database/entities/stage-extension-request.entity';
import { ReevaluationRequest } from '@/database/entities/reevaluation-request.entity';
import { partnerLastSignInSql } from '../organizations/partner-onboarding';
import { NotFoundException } from '@nestjs/common';

export interface ReportCall { id: string; teamId: string; stageId: string; model: string; startedAt: Date; estimatedUsd: number | null; inputTokens: number | null; outputTokens: number | null }
export interface ReportActivity { participantId: string; at: Date; count: number; lastAt: Date }
export interface ReportData {
  cohort: Cohort; participants: Participant[]; teams: Team[]; memberships: TeamMember[]; briefs: Brief[]; partners: Organization[];
  events: BriefEvent[]; mentorConnections?: Map<string, number>; queueControls: EvaluationQueueControl[];
  stages: Stage[]; submissions: Submission[]; evaluations: Evaluation[]; jobs: EvaluationJob[]; timings: TeamStageTiming[];
  mentors: Mentor[]; claims: MentorClaim[]; assignments: MentorAssignment[]; sessions: ScheduledSession[]; payments: MentorPayment[];
  verticals: Vertical[]; extensions: StageExtensionRequest[]; rereviews: ReevaluationRequest[];
  partnerSignIns: Array<{ id: string; lastAt: Date | null }>; calls: ReportCall[]; activity: ReportActivity[];
}

/** All report data comes from one read-only snapshot. Query count is independent of team/sector count. */
export async function loadReportData(db: EntityManager, cohortId: string): Promise<ReportData> {
  const cohort = await db.findOneBy(Cohort, { id: cohortId });
  if (!cohort) throw new NotFoundException('Cohort not found');
  await resolveCohortTeamDeadlines(db, cohort);
  const teams = await db.find(Team, { where: { cohortId }, relations: ['brief'], order: { name: 'ASC', id: 'ASC' } });
  const ids = teams.map(t => t.id);
  const forTeams = <T extends ObjectLiteral>(entity: new () => T) => ids.length ? db.getRepository(entity).find({ where: { teamId: In(ids) } as never }) : Promise.resolve([] as T[]);
  const [events, queueControls, participants, memberships, briefs, partners, stages, submissions, evaluations, jobs, timings, mentors, claims, assignments, sessions, payments, verticals, extensions, rereviews, partnerSignIns, calls, activity] = [
    await db.createQueryBuilder(BriefEvent, 'e').innerJoin('e.brief', 'b', 'b.cohortId=:cohortId', { cohortId }).select(['e.id','e.briefId','e.title','e.startAt','e.endAt','e.status']).getMany(),
    await db.find(EvaluationQueueControl, { where: { cohortId } }),
    await db.find(Participant, { where: { cohortId }, relations: ['preference'], select: {
      id: true, cohortId: true, participantId: true, firstName: true, lastName: true, email: true, phoneNumber: true, whatsappNumber: true,
      country: true, institution: true, gender: true, group: true, status: true, onboardingComplete: true, mustChangePassword: true,
      preferredLanguage: true, otherLanguage: true, languageProficiency: true, developmentExperience: true, testingExperience: true,
      deploymentExperience: true, builderConfirm: true, programmeOptedOut: true, learningCertificateIssued: true, learningCertificateId: true,
      learningFinishedAllLessons: true, learningHalfwayReached: true, learningImportedAt: true, fieldOfStudy: true, createdAt: true, updatedAt: true,
    }, order: { lastName: 'ASC', id: 'ASC' } }),
    await forTeams(TeamMember), await db.find(Brief, { where: { cohortId }, relations: ['organization', 'vertical'], order: { title: 'ASC', id: 'ASC' } }),
    await db.find(Organization, { where: { cohortId }, order: { name: 'ASC', id: 'ASC' } }), await db.find(Stage, { where: { cohortId }, order: { number: 'ASC' } }),
    ids.length ? await db.createQueryBuilder(Submission, 's').where('s.teamId IN (:...ids)', { ids })
      .select(['s.id', 's.teamId', 's.stageId', 's.status', 's.version', 's.submittedAt', 's.approvedAt', 's.evaluatedAt', 's.githubUrl', 's.isLate', 's.createdAt', 's.updatedAt', 's.feedback'])
      .addSelect(`jsonb_build_object('briefId',s.content->'briefId','deploymentUrl',s.content->'deploymentUrl')`, 'reportContent')
      .getRawAndEntities().then(result => result.entities.map((s, i) => Object.assign(s, { content: result.raw[i].reportContent }))) : [],
    await forTeams(Evaluation),
    // Latest attempt, not every historical failure. Superseded attempts still remain in spend totals.
    ids.length ? await db.createQueryBuilder(EvaluationJob, 'j').distinctOn(['j.teamId', 'j.stageId'])
      .where('j.teamId IN (:...ids)', { ids }).select(['j.id', 'j.teamId', 'j.stageId', 'j.status', 'j.createdAt', 'j.updatedAt'])
      .orderBy('j.teamId').addOrderBy('j.stageId').addOrderBy('j.createdAt', 'DESC').addOrderBy('j.id', 'DESC').getMany() : [],
    await forTeams(TeamStageTiming), await db.find(Mentor, { where: { cohortId }, order: { lastName: 'ASC', id: 'ASC' } }),
    await forTeams(MentorClaim), await forTeams(MentorAssignment), await db.createQueryBuilder(ScheduledSession, 's').innerJoin('s.mentor', 'm', 'm.cohortId=:cohortId', { cohortId }).getMany(),
    await db.createQueryBuilder(MentorPayment, 'p').innerJoin('p.mentor', 'm', 'm.cohortId=:cohortId', { cohortId }).getMany(),
    await db.find(Vertical, { where: { cohortId }, order: { name: 'ASC' } }), await forTeams(StageExtensionRequest), await forTeams(ReevaluationRequest),
    await db.createQueryBuilder(Organization, 'o').select('o.id', 'id').addSelect(partnerLastSignInSql('o.id'), 'lastAt').where('o.cohortId=:cohortId', { cohortId }).getRawMany(),
    await db.query(`SELECT id, team_id AS "teamId", stage_id AS "stageId", model, started_at AS "startedAt", estimated_usd::float8 AS "estimatedUsd", input_tokens::float8 AS "inputTokens", output_tokens::float8 AS "outputTokens" FROM evaluation_ai_calls WHERE cohort_id=$1 ORDER BY started_at DESC,id`, [cohortId]),
    // Successful participant writes only. GET polling, failed requests, auth refresh and support views are not engagement.
    await db.query(`SELECT participant_id AS "participantId", date_trunc('day',created_at) AS at, count(*)::int AS count, max(created_at) AS "lastAt"
      FROM activity_logs WHERE cohort_id=$1 AND portal='participant' AND participant_id IS NOT NULL
        AND method IN ('POST','PATCH','PUT','DELETE') AND status_code BETWEEN 200 AND 299
        AND path !~ '/(auth|notifications|presence|heartbeat|read|typing)(/|$)'
      GROUP BY participant_id,date_trunc('day',created_at) ORDER BY at`, [cohortId]),
  ];
  const mentorConnections = await mentorConnectionCounts(db, mentors.map(m => m.id));
  return { cohort, mentorConnections, events, queueControls, teams, participants, memberships, briefs, partners, stages, submissions, evaluations, jobs, timings, mentors, claims, assignments, sessions, payments, verticals, extensions, rereviews, partnerSignIns, calls, activity };
}
