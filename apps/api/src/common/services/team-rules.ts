import { applyTeamStageTiming, resolveTeamStageTiming } from "./team-stage-timing";
import { assertProposalPassed } from "./team-workflow";
import { resolveCohortTeamDeadlines } from "./cohort-team-deadlines";
import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { builderRequirementForTeam, ATF_TEAM_MAX, canShareTeam, evaluateTeamRules, normalizeTeamCountry, participantTeamIssues, type TeamRuleParticipant } from "@acmp/shared";
import { Participant, ParticipantStatus } from "@/database/entities/participant.entity";
import { Team, TeamMember, TeamMemberStatus, TeamRole, TeamStatus, TeamInvitation, InvitationStatus } from "@/database/entities/team.entity";
import { RefreshToken } from "@/database/entities/refresh-token.entity";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Stage } from "@/database/entities/stage.entity";
import { briefCountry } from "./brief-country-access";
import { AuditAction, AuditLog } from "@/database/entities/audit-log.entity";
import { isParticipantView } from "@/auth/participant-view-context";
import { backfillCapacity } from "./team-recruitment";

export async function teamRuleContext(manager: EntityManager, teamId: string) {
  const team = await manager.findOne(Team, { where: { id: teamId }, relations: ["cohort", "brief", "brief.organization", "members", "members.participant", "members.participant.preference"] });
  if (!team) throw new NotFoundException("Team not found");
  if (!team.cohort) throw new BadRequestException("The team cohort is no longer active");
  const members = team.members.filter(member => member.status === TeamMemberStatus.CONFIRMED).sort((a, b) => Number(b.role === TeamRole.LEAD) - Number(a.role === TeamRole.LEAD)).map(member => member.participant || Object.assign(new Participant(), { id: member.participantId, cohortId: team.cohortId, country: "", status: ParticipantStatus.INACTIVE, onboardingComplete: false }));
  await resolveCohortTeamDeadlines(manager, team.cohort);
  let stageTimings: Awaited<ReturnType<typeof resolveTeamStageTiming>> = new Map();
  if (team.cohort.stageTimingMode === "rolling") {
    stageTimings = await resolveTeamStageTiming(manager, team);
    const stages = await manager.find(Stage, { where: { cohortId: team.cohortId } });
    const proposal = stages.find(stage => stage.workflowKey === "proposal");
    team.cohort.teamRuleDeadlines = { joining: null, certification: proposal ? stageTimings.get(proposal.id)?.dueAt || null : null };
  }
  if (team.cohort.stageTimingMode !== "rolling" && team.cohort.learningCertificationStageId) {
    const stage = await manager.findOneBy(Stage, { id: team.cohort.learningCertificationStageId });
    if (stage) {
      await applyTeamStageTiming(manager, stage, team);
      team.cohort.teamRuleDeadlines = { joining: team.cohort.teamRuleDeadlines?.joining || null, certification: stage.deadline.toISOString() };
    }
  }
  const problemCountry = team.brief ? briefCountry(team.brief) : undefined;
  const report = evaluateTeamRules(team.cohort, members, { builderPolicy: builderRequirementForTeam(team.builderPolicy), competitionCountry: team.competitionCountry, problemCountry, hasBrief: !!team.briefId,
    registeredAt: team.registeredAt, challengeStartedAt: team.challengeStartedAt });
  if (team.briefId && (!team.brief || team.brief.status !== "approved")) {
    report.challengeIssues.push({ code: "brief_approval", message: "The assigned brief must still be approved" }); report.canStartChallenge = false;
  }
  if (team.status === TeamStatus.DISQUALIFIED) {
    const issue = { code: "disqualified", message: "Disqualified teams cannot register or start the challenge" };
    report.registrationIssues.push(issue); report.challengeIssues.push(issue); report.canRegister = false; report.canStartChallenge = false;
  }
  return { team, members, report, stageTimings };
}

/** Read-only assessment; disabling a programme stage cannot enable legacy activation. */
export async function teamBuildActivation(manager: EntityManager, { team, report }: Pick<Awaited<ReturnType<typeof teamRuleContext>>, "team" | "report">) {
  const proposal = await manager.findOne(Stage, { where: { cohortId: team.cohortId, workflowKey: "proposal" } });
  const mode = proposal ? "automatic" as const : "manual" as const;
  const blockers = report.challengeIssues.map(issue => issue.message);
  if (proposal) {
    if (![CohortStatus.ACTIVE, CohortStatus.EVALUATION].includes(team.cohort.status)) blockers.push("The cohort must be ongoing before building can start");
    if (!proposal.isActive) blockers.push("ATF must activate the proposal stage before building can start");
    if (!team.brief || team.brief.cohortId !== team.cohortId) blockers.push("The approved brief must belong to the team's cohort");
    const warmup = await manager.findOne(Stage, { where: { cohortId: team.cohortId, workflowKey: "warmup" } });
    if (warmup && !warmup.isActive) blockers.push("ATF must activate the warmup stage before building can start");
    if (proposal.isActive && (!warmup || warmup.isActive)) {
      try { await assertProposalPassed(manager, team); }
      catch (error) {
        if (!(error instanceof ForbiddenException)) throw error;
        blockers.push(error.message);
      }
    }
  }
  return { mode, ready: report.canStartChallenge && !blockers.length,
    started: !!team.challengeStartedAt && [TeamStatus.ACTIVE, TeamStatus.SUBMITTED, TeamStatus.EVALUATED].includes(team.status), blockers: [...new Set(blockers)] };
}

/** Recheck under the team lock, preserving advanced states and existing timestamps. */
export async function reconcileTeamBuildActivation(manager: EntityManager, teamId: string, source = "reconciliation"): Promise<boolean> {
  if (isParticipantView()) return false;
  const operation = async (db: EntityManager) => {
    await db.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [teamId]);
    const context = await teamRuleContext(db, teamId);
    const { team } = context;
    if (![TeamStatus.FORMING, TeamStatus.ACTIVE, TeamStatus.SUBMITTED, TeamStatus.EVALUATED].includes(team.status)) return false;
    const activation = await teamBuildActivation(db, context);
    if (activation.mode !== "automatic" || !activation.ready) return false;
    if (activation.started) return true;
    const before = { status: team.status, challengeStartedAt: team.challengeStartedAt?.toISOString() || null };
    const status = team.status === TeamStatus.FORMING ? TeamStatus.ACTIVE : team.status;
    const challengeStartedAt = team.challengeStartedAt || new Date();
    await db.update(Team, teamId, { status, challengeStartedAt });
    await db.save(AuditLog, db.create(AuditLog, { action: AuditAction.STATUS_CHANGE, entityType: "Team", entityId: teamId,
      description: "Automatically unlocked the build phase", before, after: { status, challengeStartedAt: challengeStartedAt.toISOString() },
      metadata: { source, briefId: team.briefId, briefAssignmentId: team.briefAssignmentId, automatic: true } }));
    return true;
  };
  return manager.queryRunner?.isTransactionActive ? operation(manager) : manager.transaction(operation);
}
export function assertJoiningWindow(cohort: Cohort) {
  if (cohort.status !== "active") throw new BadRequestException("Team formation requires an active cohort");
  if (cohort.stageTimingMode === "rolling") { if (!cohort.formationOpen) throw new BadRequestException("Team formation is closed"); return; }
  const deadline = cohort.teamRuleDeadlines?.joining;
  if (!deadline) throw new BadRequestException("Staff must select a team-joining deadline stage for this cohort");
  if (!Number.isFinite(Date.parse(deadline)) || Date.now() > Date.parse(deadline)) throw new BadRequestException("The team joining and registration deadline has passed");
}
export async function assertParticipantTeamAdmission(manager: EntityManager, cohort: Cohort, participantId: string, members: TeamRuleParticipant[] = []) {
  await resolveCohortTeamDeadlines(manager, cohort);
  assertJoiningWindow(cohort);
  const participant = await manager.findOne(Participant, { where: { id: participantId }, relations: ["preference"] });
  if (!participant) throw new NotFoundException("Participant not found");
  const issues = participantTeamIssues(participant, cohort);
  if (issues.length) throw new BadRequestException(issues.map(issue => issue.message).join("; "));
  const roster = [...members.filter(member => member.id !== participant.id), participant];
  if (!canShareTeam(roster)) throw new BadRequestException("Cross-country teams require every member, including you, to opt in to cross-country teaming in their matching preferences");
  return participant;
}
export async function assertMemberAdmission(manager: EntityManager, teamId: string, participantId: string, requireRequestSlot = false) {
  // Serialize admission with the lead's recruitment setting and all other roster changes.
  await manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [teamId]);
  const { team, members } = await teamRuleContext(manager, teamId);
  if (team.recruitmentOpen === false) throw new BadRequestException("This team is marked complete and is closed to new members. The team lead must reopen recruitment first.");
  if (team.status === TeamStatus.DISQUALIFIED) throw new BadRequestException("Disqualified teams cannot add members");
  if (!members.some(member => member.id === participantId) && members.length >= Math.min(ATF_TEAM_MAX, team.cohort.teamSizeMax || ATF_TEAM_MAX)) throw new BadRequestException("Team has reached maximum capacity");
  if (requireRequestSlot) {
    if (team.status !== TeamStatus.FORMING) throw new BadRequestException("Team is no longer accepting new members");
    if (!backfillCapacity(team).availableSlots) throw new BadRequestException("This team's remaining spots already have pending requests. You can join by direct invitation if a spot is still open.");
  }
  return assertParticipantTeamAdmission(manager, team.cohort, participantId, members);
}
export async function clearTeamRegistration(manager: EntityManager, teamId: string) {
  const { team, report } = await teamRuleContext(manager, teamId);
  const issues = report.registrationIssues.filter(issue => !(team.cohort.status === CohortStatus.EVALUATION && issue.code === "cohort_inactive"));
  if (team.registeredAt && team.status !== TeamStatus.DISQUALIFIED && !issues.length) return;
  await manager.createQueryBuilder().update(Team).set({ registeredAt: null, challengeStartedAt: null, status: TeamStatus.FORMING }).where("id = :id AND status <> :disqualified", { id: teamId, disqualified: TeamStatus.DISQUALIFIED }).execute();
}
export async function assertChallengeStarted(manager: EntityManager, teamId: string) {
  // Catch up a legitimate build submission before the next reconciliation tick.
  await reconcileTeamBuildActivation(manager, teamId, "build_submission");
  const context = await teamRuleContext(manager, teamId);
  const { team, report } = context;
  const activation = await teamBuildActivation(manager, context);
  if (activation.mode === "automatic" && !activation.ready) throw new ForbiddenException(activation.blockers.join("; "));
  await assertProposalPassed(manager, team);
  if (!team.challengeStartedAt || ![TeamStatus.ACTIVE, TeamStatus.SUBMITTED, TeamStatus.EVALUATED].includes(team.status) || !report.canStartChallenge) {
    throw new ForbiddenException("The team must register and pass all learning certificate checks before starting challenge work. " + report.challengeIssues.map(issue => issue.message).join("; "));
  }
}
export async function applyProgrammeOptOut(manager: EntityManager, participantId: string) {
  const memberships = await manager.find(TeamMember, { where: { participantId } });
  const teamIds = [...new Set(memberships.map(member => member.teamId))].sort();
  for (const teamId of teamIds) {
    await manager.query("SELECT id FROM teams WHERE id = $1 FOR UPDATE", [teamId]);
    await manager.delete(TeamMember, { teamId, participantId });
    const remaining = await manager.find(TeamMember, { where: { teamId, status: TeamMemberStatus.CONFIRMED }, order: { joinedAt: "ASC", id: "ASC" } });
    if (remaining.length && !remaining.some(member => member.role === TeamRole.LEAD)) await manager.update(TeamMember, remaining[0].id, { role: TeamRole.LEAD });
    await clearTeamRegistration(manager, teamId);
  }
  await manager.delete(TeamInvitation, { participantId, status: InvitationStatus.PENDING });
  // Revoke all programme chat memberships as well as the team roster entry.
  await manager.query("UPDATE channel_members SET left_at = NOW() WHERE member_id = $1 AND member_type = 'participant' AND left_at IS NULL", [participantId]);
  await manager.update(Participant, participantId, { status: ParticipantStatus.INACTIVE });
  await manager.update(RefreshToken, { participantId, isRevoked: false }, { isRevoked: true, revokedAt: new Date(), revokedReason: "Programme opt-out" });
  return teamIds;
}
export const chooseCompetitionCountry = (members: TeamRuleParticipant[], briefCountry?: string | null) => {
  const preferred = normalizeTeamCountry(briefCountry);
  if (preferred && members.some(member => normalizeTeamCountry(member.country).toLowerCase() === preferred.toLowerCase())) return preferred;
  const counts = members.reduce((map, member) => { const country = normalizeTeamCountry(member.country); map.set(country, (map.get(country) || 0) + 1); return map; }, new Map<string, number>());
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || "";
};
