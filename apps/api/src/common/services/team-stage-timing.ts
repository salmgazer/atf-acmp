import { evaluateTeamRules, TEAM_WORKFLOW_STEPS } from "@acmp/shared";
import { isParticipantView } from "@/auth/participant-view-context";
import { EntityManager } from "typeorm";
import { BadRequestException } from "@nestjs/common";
import { Cohort } from "@/database/entities/cohort.entity";
import { Participant, ParticipantStatus } from "@/database/entities/participant.entity";
import { Team, TeamMemberStatus } from "@/database/entities/team.entity";
import { Stage, Submission, TeamStageTiming } from "@/database/entities/stage.entity";
import { proposalReadyAt, warmupIsPassed } from "./team-workflow";
import { rollingSchedule, ScheduleRecord } from "./rolling-stage-schedule";

type TeamClock = NonNullable<Stage["teamTiming"]>;
const time = (value?: Date | null) => value?.getTime() ?? null;
const unchanged = (saved: TeamStageTiming, next: ScheduleRecord) =>
  saved.allowanceDays === next.allowanceDays && time(saved.startedAt) === time(next.startedAt) &&
  time(saved.dueAt) === time(next.dueAt) && time(saved.completedAt) === time(next.completedAt);

/** Synchronize clocks from completion events; serialize configuration changes with the cohort share lock. */
export async function resolveTeamStageTiming(manager: EntityManager, team: Team): Promise<Map<string, TeamClock>> {
  const cohort = team.cohort || await manager.findOne(Cohort, { where: { id: team.cohortId } });
  if (cohort?.stageTimingMode !== "rolling") return new Map();
  const operation = async (db: EntityManager) => {
    if (!isParticipantView()) {
      await db.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [team.id]);
      await db.query("SELECT id FROM cohorts WHERE id=$1 FOR SHARE", [team.cohortId]);
    }
    const current = await db.findOneOrFail(Team, { where: { id: team.id }, relations: ["cohort", "brief", "members", "members.participant"] });
    if (current.cohort.stageTimingMode !== "rolling") return new Map<string, TeamClock>();
    const stages = (await db.find(Stage, { where: { cohortId: team.cohortId }, order: { number: "ASC" } })).filter(stage => stage.workflowKey);
    const keys = TEAM_WORKFLOW_STEPS.map(step => step.key);
    const byKey = (key: string) => stages.find(stage => stage.workflowKey === key);
    for (const [index, key] of keys.entries()) {
      const stage = byKey(key), previous = index ? byKey(keys[index - 1]) : null;
      if (!stage || stage.previousStageId !== (previous?.id || null) ||
        (!["team", "evaluation"].includes(key) && (!Number.isInteger(stage.allowedDays) || stage.allowedDays! < 1 || stage.allowedDays! > 3650))) {
        throw new BadRequestException("Staff must finish configuring the rolling stage sequence and day allowances");
      }
    }
    const submissions = await db.find(Submission, { where: { teamId: team.id } });
    const submission = (key: string) => submissions.find(item => item.stageId === byKey(key)?.id);
    // A missing/soft-deleted participant must block eligibility, rather than crashing progress or being silently ignored.
    const members = current.members.filter(member => member.status === TeamMemberStatus.CONFIRMED).map(member => member.participant ||
      Object.assign(new Participant(), { id: member.participantId, cohortId: team.cohortId, country: "", status: ParticipantStatus.INACTIVE, onboardingComplete: false }));
    const learningComplete = members.length > 0 && members.every(member => member.learningFinishedAllLessons && member.learningCertificateIssued && member.learningCertificateId?.trim());
    const proposal = submission("proposal"), warmup = submission("warmup"), final = submission("build");
    const problemChosen = !!current.registeredAt && !!current.briefId && current.brief?.status === "approved";
    const proposalStage = byKey("proposal")!;
    const warmupStage = byKey("warmup")!;
    const proposedAt = proposalReadyAt(proposal, current, proposalStage);
    const passedWarmup = warmupIsPassed(warmup, warmupStage, current);
    const later = (...dates: Array<Date | null | undefined>) => new Date(Math.max(...dates.filter((date): date is Date => !!date).map(date => new Date(date).getTime())));
    const proposalCompleted = proposedAt && learningComplete ? later(proposedAt,
      ...members.map(member => member.learningCompletedAt),
      ...members.map(member => member.learningCertificateDate ? new Date(member.learningCertificateDate) : null)) : null;
    const times: Record<string, Date | null> = {
      team: current.createdAt,
      problem: problemChosen ? later(current.problemChosenAt, current.registeredAt, current.createdAt) : null,
      proposal: proposalCompleted,
      warmup: passedWarmup ? warmup!.evaluatedAt! : null,
      evaluation: proposalCompleted && passedWarmup ? later(proposalCompleted, warmup!.evaluatedAt) : null,
      build: final?.submittedAt && final.content.briefId === current.briefId && !["draft", "rejected"].includes(final.status) ? final.submittedAt : null,
    };
    const events = new Map(stages.map(stage => [stage.id, times[stage.workflowKey!] || null]));
    const enforceSequence = () => {
      for (const key of keys) {
        const stage = byKey(key)!;
        if (stage.previousStageId && !events.get(stage.previousStageId)) events.set(stage.id, null);
      }
    };
    enforceSequence();
    const old = await db.find(TeamStageTiming, { where: { teamId: team.id } });
    const schedule = () => {
      let savedClocks = old;
      if (proposalStage.requirements?.proposalAiAutoApproval) {
        const completedAt = events.get(proposalStage.id);
        // A warmup clock previously started at submission must start at approval instead.
        savedClocks = old.filter(clock => clock.stageId !== warmupStage.id ||
          (!!completedAt && (!clock.startedAt || clock.startedAt >= completedAt)))
          .map(clock => clock.stageId === proposalStage.id && !!clock.completedAt &&
            (!completedAt || clock.completedAt < completedAt) ? { ...clock, completedAt: null } : clock);
      }
      return rollingSchedule(stages, events, savedClocks, current.cohort.rollingStartedAt || current.createdAt, current.briefId || null);
    };
    let records = schedule();
    const certification = records.find(record => record.stageId === byKey("proposal")?.id)?.dueAt?.toISOString() || null;
    const learningIssues = evaluateTeamRules({ ...current.cohort, teamRuleDeadlines: { joining: null, certification } }, members,
      { registeredAt: current.registeredAt, challengeStartedAt: current.challengeStartedAt }).challengeIssues;
    if (learningIssues.some(issue => ["certificate", "certificate_date", "certificate_deadline"].includes(issue.code))) {
      events.set(byKey("proposal")!.id, null);
      enforceSequence();
      records = schedule();
    }
    const result = new Map<string, TeamClock>();
    for (const record of records) {
      const stage = stages.find(item => item.id === record.stageId)!;
      const saved = old.find(row => row.stageId === stage.id && row.contextBriefId === record.contextBriefId);
      if (!isParticipantView() && (record.startedAt || saved) && (!saved || !unchanged(saved, record))) {
        const conflict = record.contextBriefId ? "(team_id,stage_id,context_brief_id) WHERE context_brief_id IS NOT NULL" : "(team_id,stage_id) WHERE context_brief_id IS NULL";
        await db.query(`INSERT INTO team_stage_timings(team_id,stage_id,context_brief_id,started_at,due_at,completed_at,allowance_days)
          VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT ${conflict} DO UPDATE SET
          started_at=EXCLUDED.started_at,due_at=EXCLUDED.due_at,completed_at=EXCLUDED.completed_at,allowance_days=EXCLUDED.allowance_days,updated_at=now()`,
        [team.id, stage.id, record.contextBriefId, record.startedAt, record.dueAt, record.completedAt, record.allowanceDays]);
      }
      result.set(stage.id, { mode: "rolling", startedAt: record.startedAt?.toISOString() || null, dueAt: record.dueAt?.toISOString() || null,
        completedAt: record.completedAt?.toISOString() || null, allowedDays: record.allowanceDays, previousStageId: stage.previousStageId,
        previousStageName: stages.find(item => item.id === stage.previousStageId)?.name || null,
        unlocked: stage.workflowKey === "team" ? current.cohort.formationOpen : !!stage.previousStageId && !!events.get(stage.previousStageId) });
    }
    return result;
  };
  return isParticipantView() || manager.queryRunner?.isTransactionActive ? operation(manager) : manager.transaction(operation);
}

export async function applyTeamStageTiming(manager: EntityManager, stage: Stage, team: Team): Promise<Stage> {
  if (stage.cohortId !== team.cohortId) throw new BadRequestException("Stage and team must belong to the same cohort");
  const timing = (await resolveTeamStageTiming(manager, team)).get(stage.id);
  if (timing) {
    stage.teamTiming = timing;
    stage.startDate = timing.startedAt ? new Date(timing.startedAt) : null;
    if (timing.dueAt) stage.deadline = new Date(timing.dueAt);
  }
  return stage;
}
