import { evaluateTeamRules } from "@acmp/shared";
import { EntityManager } from "typeorm";
import { BadRequestException } from "@nestjs/common";
import { Cohort } from "@/database/entities/cohort.entity";
import { Team, TeamMemberStatus } from "@/database/entities/team.entity";
import { Stage, Submission, TeamStageTiming } from "@/database/entities/stage.entity";
import { proposalIsSubmitted, warmupIsPassed } from "./team-workflow";
import { rollingSchedule } from "./rolling-stage-schedule";

/** Persist each team's first clock start, using actual completion events and an explicit stage chain. */
export async function resolveTeamStageTiming(manager: EntityManager, team: Team): Promise<Map<string, NonNullable<Stage["teamTiming"]>>> {
  const cohort = team.cohort || await manager.findOne(Cohort, { where: { id: team.cohortId } });
  if (cohort?.stageTimingMode !== "rolling") return new Map();
  const operation = async (db: EntityManager) => {
    await db.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [team.id]);
    await db.query("SELECT id FROM cohorts WHERE id=$1 FOR SHARE", [team.cohortId]);
    const current = await db.findOneOrFail(Team, { where: { id: team.id }, relations: ["cohort", "brief", "members", "members.participant"] });
    if (current.cohort.stageTimingMode !== "rolling") return new Map<string, NonNullable<Stage["teamTiming"]>>();
    const stages = (await db.find(Stage, { where: { cohortId: team.cohortId }, order: { number: "ASC" } })).filter(stage => stage.workflowKey);
    const keys = ["team", "problem", "proposal", "warmup", "evaluation", "build"];
    for (let i = 0; i < keys.length; i++) {
      const stage = stages.find(item => item.workflowKey === keys[i]), previous = i ? stages.find(item => item.workflowKey === keys[i - 1]) : null;
      if (!stage || stage.previousStageId !== (previous?.id || null) || (!["team", "evaluation"].includes(keys[i]) && (!Number.isInteger(stage.allowedDays) || stage.allowedDays! < 1))) throw new BadRequestException("Staff must finish configuring the rolling stage sequence and day allowances");
    }
    const submissions = await db.find(Submission, { where: { teamId: team.id } });
    const byKey = (key: string) => stages.find(stage => stage.workflowKey === key);
    const submission = (key: string) => submissions.find(item => item.stageId === byKey(key)?.id);
    const members = current.members.filter(member => member.status === TeamMemberStatus.CONFIRMED).map(member => member.participant);
    const learningComplete = members.length > 0 && members.every(member => member?.learningFinishedAllLessons && member.learningCertificateIssued && member.learningCertificateId?.trim());
    const proposal = submission("proposal"), warmup = submission("warmup"), final = submission("build");
    const problemChosen = !!current.registeredAt && !!current.briefId && current.brief?.status === "approved";
    const proposed = proposalIsSubmitted(proposal, current), passedWarmup = warmupIsPassed(warmup, byKey("warmup"), current);
    const later = (...dates: Array<Date | null | undefined>) => new Date(Math.max(...dates.filter((date): date is Date => !!date).map(date => new Date(date).getTime())));
    const times: Record<string, Date | null> = {
      team: current.createdAt,
      problem: problemChosen ? later(current.problemChosenAt, current.registeredAt, current.createdAt) : null,
      proposal: proposed && learningComplete ? later(proposal!.submittedAt, ...members.map(member => member.learningCertificateDate ? new Date(member.learningCertificateDate) : null)) : null,
      warmup: passedWarmup ? warmup!.evaluatedAt! : null,
      evaluation: proposed && learningComplete && passedWarmup ? later(proposal!.submittedAt, warmup!.evaluatedAt) : null,
      build: final?.submittedAt && final.content.briefId === current.briefId && !["draft", "rejected"].includes(final.status) ? final.submittedAt : null,
    };
    const events = new Map(stages.map(stage => [stage.id, times[stage.workflowKey!] || null]));
    const old = await db.find(TeamStageTiming, { where: { teamId: team.id } });
    const schedule = () => rollingSchedule(stages, events, old, current.cohort.rollingStartedAt || current.createdAt, current.briefId || null);
    let records = schedule();
    const certification = records.find(record => record.stageId === byKey("proposal")?.id)?.dueAt?.toISOString() || null;
    const learningIssues = evaluateTeamRules({ ...current.cohort, teamRuleDeadlines: { joining: null, certification } }, members,
      { registeredAt: current.registeredAt, challengeStartedAt: current.challengeStartedAt }).challengeIssues;
    if (learningIssues.some(issue => ["certificate", "certificate_date", "certificate_deadline"].includes(issue.code))) {
      events.set(byKey("proposal")!.id, null);
      events.set(byKey("evaluation")!.id, null);
      records = schedule();
    }
    const result = new Map<string, NonNullable<Stage["teamTiming"]>>();
    for (const record of records) {
      const stage = stages.find(item => item.id === record.stageId)!;
      if (record.startedAt || old.some(row => row.stageId === record.stageId)) {
        await db.query(`INSERT INTO team_stage_timings(team_id,stage_id,context_brief_id,started_at,due_at,completed_at,allowance_days)
          VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(team_id,stage_id) DO UPDATE SET context_brief_id=EXCLUDED.context_brief_id,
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
  return manager.queryRunner?.isTransactionActive ? operation(manager) : manager.transaction(operation);
}

export async function applyTeamStageTiming(manager: EntityManager, stage: Stage, team: Team): Promise<Stage> {
  if (stage.cohortId !== team.cohortId) throw new BadRequestException("Stage and team must belong to the same cohort");
  const timing = (await resolveTeamStageTiming(manager, team)).get(stage.id);
  if (timing) { stage.teamTiming = timing; stage.startDate = timing.startedAt ? new Date(timing.startedAt) : null; if (timing.dueAt) stage.deadline = new Date(timing.dueAt); }
  return stage;
}
