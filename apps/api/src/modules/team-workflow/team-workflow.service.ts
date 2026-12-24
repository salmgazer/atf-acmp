import { participantSubmissionView, submissionDecisionReleased } from "@/common/services/evaluation-publication";
import { applyTeamStageTiming } from "@/common/services/team-stage-timing";
import { mentorAccessForTeam } from "@/common/services/mentor-access";
import { EvaluationJob } from "@/database/entities/evaluation.entity";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { TEAM_WORKFLOW_STEPS, TEAM_BRIEF_FIELDS, validateProgrammeForm, fieldVisible, isLearningCertificationIssue, normalizeTeamCountry, TeamBriefPreference } from "@acmp/shared";
import { BriefContact } from "@/database/entities/brief-contact.entity";
import { AuditAction, AuditLog } from "@/database/entities/audit-log.entity";
import { CacheService, CACHE_KEYS } from "@/common/cache/cache.service";
import { Team, TeamMember, TeamMemberStatus, TeamRole, TeamStatus } from "@/database/entities/team.entity";
import { Brief, BriefFitBand, BriefStatus, calculateBriefScores } from "@/database/entities/brief.entity";
import { TeamBriefDetails } from "@/database/entities/team-brief-details.entity";
import { grantStageCorrection, stageBriefContext } from "@/common/services/stage-corrections";
import { Stage, Submission, SubmissionStatus, TeamStageTiming } from "@/database/entities/stage.entity";
import { Vertical } from "@/database/entities/vertical.entity";
import { GitHubAnalysis } from "@/database/entities/github-analysis.entity";
import { assertProposalPassed, proposalApprovedAt, proposalSubmittedAt, warmupIsPassed } from "@/common/services/team-workflow";
import { hasWarmupCarryover } from "@/common/services/warmup-carryover";
import { latestProposalEvaluationJob, proposalEvaluationContext } from "@/modules/evaluations/proposal-evaluation";
import { JournalEntry } from "@/database/entities/journal.entity";
import { teamRuleContext, teamBuildActivation } from "@/common/services/team-rules";
import { UploadService } from "@/common/services/upload.service";
import { afterCommit, Transactional } from "@/common/decorators/transactional.decorator";
import { NotificationsService } from "../notifications/notifications.service";
import { NotificationRecipientType, NotificationType } from "@/database/entities/notification.entity";
import { User, Role } from "@/database/entities/user.entity";
import { Participant } from "@/database/entities/participant.entity";
import { ReviewTeamBriefDto, SaveTeamBriefDto, UpdateTeamBriefContactEmailDto } from "./team-workflow.dto";

function briefSuitabilityWarnings(brief: Brief): string[] {
  const warnings: string[] = [];
  if (brief.fitScore == null) {
    warnings.push("The brief has no recorded fit score. Review the suitability answers and supporting evidence before deciding.");
  } else if (brief.fitScore < 45) {
    warnings.push(`The fit score is ${brief.fitScore}/100, below the recommended 45/100. Check that the problem needs AI, that the evidence supports it, and that the team can deliver a prototype.`);
  }
  if (brief.scoreOverride) {
    switch (brief.fitBand) {
      case BriefFitBand.OVERRIDE_SIMPLER_TOOL:
        warnings.push("The answers describe routine work with straightforward rules. Review ‘What best describes the problem?’ and ‘How would teaching someone new to handle this go?’ against the evidence. Confirm what AI would do that simpler automation cannot.");
        break;
      case BriefFitBand.OVERRIDE_DIGITISE:
        warnings.push("The answers indicate there is no existing system. Confirm how the work is done today, what has been digitised, and whether digitising the workflow should come first.");
        break;
      case BriefFitBand.OVERRIDE_COLLECT_DATA:
        warnings.push("The answers indicate very little data is available. Check what the team can access or collect with permission and whether that is enough to test its approach.");
        break;
      default:
        warnings.push("The suitability answers triggered a flag. Review the answers and supporting evidence before deciding.");
    }
  }
  return warnings;
}

@Injectable()
export class TeamWorkflowService {
  constructor(@InjectRepository(Team) private readonly teams: Repository<Team>, private readonly uploads: UploadService,
    private readonly notifications: NotificationsService, @Optional() private readonly cache?: CacheService) {}
  private get manager() { return this.teams.manager; }

  async membership(participantId: string, leadOnly = false) {
    const member = participantId ? await this.manager.findOne(TeamMember, { where: { participantId, status: TeamMemberStatus.CONFIRMED } }) : null;
    if (!member || (leadOnly && member.role !== TeamRole.LEAD)) throw new ForbiddenException(leadOnly ? "Only the confirmed team lead can submit a team brief" : "Join a confirmed team first");
    return member;
  }

  async progressForParticipant(participantId: string) {
    const member = await this.manager.findOne(TeamMember, { where: { participantId, status: TeamMemberStatus.CONFIRMED } });
    if (!member) {
      const participant = await this.manager.findOne(Participant, { where: { id: participantId }, relations: ["cohort"] });
      const stages = participant ? await this.manager.find(Stage, { where: { cohortId: participant.cohortId } }) : [];
      const rolling = participant?.cohort?.stageTimingMode === "rolling";
      return { team: null, timingMode: rolling ? "rolling" : "fixed", formationOpen: participant?.cohort?.formationOpen, steps: TEAM_WORKFLOW_STEPS.map(step => {
        const stage = stages.find(item => item.workflowKey === step.key);
        return { ...step, stageId: stage?.id, allowLateSubmissions: stage?.allowLateSubmissions, completed: false, status: step.key === "team" && (!rolling || participant?.cohort?.formationOpen) ? "available" : "locked",
          timing: rolling ? { mode: "rolling" as const, startedAt: null, dueAt: null, completedAt: null, allowedDays: stage?.allowedDays || null, previousStageId: stage?.previousStageId || null, previousStageName: stages.find(item => item.id === stage?.previousStageId)?.name || null, unlocked: step.key === "team" && !!participant?.cohort?.formationOpen } : undefined };
      }), canEdit: false, canSubmitOwnBrief: false };
    }
    const progress = await this.progress(member.teamId, true);
    const { automaticProposalReview: _automatic, proposal, ...publicProgress } = progress;
    const { aiReviewStatus, decisionSource: _source, ...publicProposal } = proposal || {};
    return { ...publicProgress, proposal: proposal ? { ...publicProposal, reviewStatus: aiReviewStatus } : null,
      canEdit: [TeamRole.LEAD, TeamRole.CO_LEAD].includes(member.role), canSubmitOwnBrief: member.role === TeamRole.LEAD };
  }

  async progress(teamId: string, participant = false) {
    const { team, members, report, stageTimings: timing } = await teamRuleContext(this.manager, teamId);
    const buildActivation = await teamBuildActivation(this.manager, { team, report });
    const stages = await this.manager.find(Stage, { where: { cohortId: team.cohortId }, order: { number: "ASC" } });
    if (team.cohort.stageTimingMode !== "rolling") {
      const corrections = await this.manager.find(TeamStageTiming, { where: { teamId } });
      for (const stage of stages) {
        const due = corrections.find(x => x.stageId === stage.id && x.contextBriefId === stageBriefContext(stage, team))?.correctionDueAt;
        if (due && due > stage.deadline) stage.deadline = due;
      }
    }
    const storedSubmissions = await this.manager.find(Submission, { where: { teamId } });
    const submissions = participant ? await Promise.all(storedSubmissions.map(s => participantSubmissionView(this.manager, s))) as Submission[] : storedSubmissions;
    const proposalStage = stages.find(stage => stage.workflowKey === "proposal");
    const proposal = submissions.find(submission => submission.stageId === proposalStage?.id);
    const proposalContext = proposal && !proposal.approvedAt && proposalStage && team.brief?.status === BriefStatus.APPROVED
      ? proposalEvaluationContext(proposalStage, team, proposal) : undefined;
    const proposalJob = proposalContext && await latestProposalEvaluationJob(this.manager, team.id, proposalStage!.id, proposalContext);
    const final = submissions.find(submission => stages.find(stage => stage.id === submission.stageId)?.workflowKey === "build");
    const ownBrief = await this.manager.findOne(Brief, { where: { submittedByTeamId: teamId, source: "team" } });
    const problemChosen = !!team.registeredAt && !!team.briefId && team.brief?.status === BriefStatus.APPROVED;
    const awaitingRegistration = !team.registeredAt && team.brief?.status === BriefStatus.APPROVED && team.status !== TeamStatus.DISQUALIFIED;
    const awaitingBriefAssignment = !!team.registeredAt && !team.briefId && team.briefPreference !== TeamBriefPreference.OWN
      && [TeamStatus.FORMING, TeamStatus.ACTIVE].includes(team.status) && members.some(member => !!member.preference?.briefRankings?.length);
    const automaticProposalReview = !!proposalStage?.requirements?.proposalAiAutoApproval;
    const submitted = !!proposalSubmittedAt(proposal, team);
    const approved = !!proposalApprovedAt(proposal, team) && !!proposalStage && await submissionDecisionReleased(this.manager, proposalStage, team, proposal);
    const proposalAwaitingApproval = submitted && !approved && proposal?.status !== SubmissionStatus.REJECTED;
    const learningComplete = members.length > 0 && !report.challengeIssues.some(isLearningCertificationIssue);
    const warmupStage = stages.find(stage => stage.workflowKey === "warmup");
    const warmup = submissions.find(submission => submission.stageId === warmupStage?.id);
    const warmupJob = warmup && await this.manager.findOne(EvaluationJob, { where: { teamId, stageId: warmupStage!.id }, order: { createdAt: "DESC" } });
    const warmupReady = problemChosen && submitted;
    const warmupPassed = warmupStage ? (warmupReady || hasWarmupCarryover(team, warmup)) && warmupIsPassed(warmup, warmupStage, team) && await submissionDecisionReleased(this.manager, warmupStage, team, warmup) : approved;
    const proposalComplete = warmupReady && approved;
    const completed = [true, problemChosen, proposalComplete, warmupPassed, warmupPassed, !!final?.submittedAt && final.content.briefId === team.briefId && !["draft", "rejected"].includes(final.status)];
    const lastJournal = await this.manager.findOne(JournalEntry, { where: { teamId }, order: { updatedAt: "DESC" } });
    const analysis = await this.manager.findOne(GitHubAnalysis, { where: { teamId }, order: { analyzedAt: "DESC" } });
    const lastPush = Date.parse(analysis?.metrics?.lastPushedAt || "");
    const buildStage = stages.find(stage => stage.workflowKey === "build");
    const buildStart = buildStage && timing.get(buildStage.id)?.startedAt;
    const activity = Math.max(timing.size ? (buildStart ? Date.parse(buildStart) : 0) : buildStage?.startDate?.getTime() || 0, Number.isFinite(lastPush) ? lastPush : 0, team.challengeStartedAt?.getTime() || 0, lastJournal?.updatedAt.getTime() || 0,
      ...submissions.filter(item => stages.find(stage => stage.id === item.stageId)?.workflowKey === "build").map(item => (item.lastSavedAt || item.updatedAt).getTime()));
    return {
      mentorAccess: await mentorAccessForTeam(this.manager, team.id, team.cohortId),
      team: { id: team.id, name: team.name, briefId: team.briefId, briefTitle: team.brief?.title, briefPreference: team.briefPreference, registered: !!team.registeredAt, githubRepoUrl: team.githubRepoUrl },
      ownBrief: ownBrief ? { id: ownBrief.id, title: ownBrief.title, status: ownBrief.status, reviewFeedback: ownBrief.reviewFeedback } : null,
      resourcesIssuedAt: team.programmeResourcesBriefId === team.briefId ? team.programmeResourcesIssuedAt : null,
      warmup: warmup ? { id: warmup.id, status: warmup.status, jobStatus: warmupJob?.status, result: warmup.feedback?.warmup, rejectionReason: warmup.rejectionReason, carriedOver: hasWarmupCarryover(team, warmup) } : null,
      learningComplete, eligibilityIssues: report.challengeIssues, buildActivation,
      inactiveFor14Days: buildActivation.ready && !final?.submittedAt && activity > 0 && Date.now() - activity >= 14 * 86400000,
      lastBuildActivityAt: activity ? new Date(activity).toISOString() : null,
      serverNow: new Date().toISOString(), timingMode: team.cohort.stageTimingMode || "fixed", formationOpen: team.cohort.formationOpen,
      steps: TEAM_WORKFLOW_STEPS.map((step, index) => {
        const stage = stages.find(item => item.workflowKey === step.key);
        const clock = stage && timing.get(stage.id);
        const isCompleted = clock ? !!clock.completedAt : completed[index];
        const previousComplete = warmupStage && (step.key === "warmup" || step.key === "evaluation")
          ? warmupReady
          : index === 0 || completed[index - 1];
        const isLocked = !stage?.isActive || (step.key === "build" && !buildActivation.ready) || (clock ? !clock.unlocked : !previousComplete);
        let status = "available";
        if (isCompleted) status = "completed";
        else if (!stage?.isActive) status = "unavailable";
        else if (isLocked) status = "locked";
        else if (step.key === "problem" && awaitingRegistration) status = "awaiting_registration";
        else if (step.key === "problem" && awaitingBriefAssignment) status = "awaiting_assignment";
        else if ((step.key === "proposal" && proposal?.status === SubmissionStatus.REJECTED) || (step.key === "warmup" && warmup?.status === SubmissionStatus.REJECTED) || (step.key === "build" && final?.status === SubmissionStatus.REJECTED)) status = "changes_requested";
        else if (step.key === "evaluation" || (step.key === "proposal" && proposalAwaitingApproval) || (step.key === "warmup" && warmup && ![SubmissionStatus.DRAFT, SubmissionStatus.REJECTED].includes(warmup.status))) status = "awaiting_review";
        return { ...step, stageId: stage?.id, startDate: clock ? clock.startedAt : stage?.startDate, deadline: clock ? clock.dueAt : stage?.deadline, allowLateSubmissions: stage?.allowLateSubmissions, timing: clock, completed: isCompleted, status };
      }),
      automaticProposalReview,
      proposal: proposal ? { id: proposal.id, status: proposal.status, score: proposal.score, approvalNotes: proposal.approvalNotes, rejectionReason: proposal.rejectionReason, evaluationNotes: proposal.evaluationNotes, aiReviewStatus: proposalJob?.status, decisionSource: proposal.feedback?.proposalDecisionSource } : null,
    };
  }

  async ownBrief(participantId: string) {
    const member = await this.membership(participantId);
    const brief = await this.manager.findOne(Brief, { where: { submittedByTeamId: member.teamId, source: "team" } });
    if (!brief) return null;
    const details = await this.manager.findOne(TeamBriefDetails, { where: { briefId: brief.id } });
    const answers = { ...(details?.answers || {}) };
    delete answers.shareWithTeams;
    return { id: brief.id, status: brief.status, reviewFeedback: brief.reviewFeedback, answers, fileUrls: details?.fileUrls || [] };
  }

  @Transactional()
  async saveOwnBrief(participantId: string, dto: SaveTeamBriefDto) {
    const member = await this.membership(participantId, true);
    await this.manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [member.teamId]);
    await this.membership(participantId, true);
    const { team, members } = await teamRuleContext(this.manager, member.teamId);
    if (team.status === TeamStatus.DISQUALIFIED || team.briefPreference !== TeamBriefPreference.OWN) throw new BadRequestException("Choose the own-brief route for an eligible team first");
    const stage = await this.manager.findOne(Stage, { where: { cohortId: team.cohortId, workflowKey: "problem" } });
    if (stage) await applyTeamStageTiming(this.manager, stage, team);
    if (!stage || !stage.isOpen()) throw new BadRequestException("The problem-selection window is closed; contact staff");
    let brief = await this.manager.findOne(Brief, { where: { submittedByTeamId: team.id, source: "team" } });
    if (brief && ![BriefStatus.DRAFT, BriefStatus.REVISION_REQUESTED, BriefStatus.REJECTED].includes(brief.status)) throw new BadRequestException("This brief has been submitted; wait for ATF's review");
    if (team.briefId) throw new BadRequestException("Ask staff to unassign the current brief before replacing it");
    const answers = { ...(dto.answers || {}) };
    delete answers.shareWithTeams;
    const errors = validateProgrammeForm(TEAM_BRIEF_FIELDS, answers, !!dto.submit);
    for (const field of TEAM_BRIEF_FIELDS) if (!fieldVisible(field, answers)) delete answers[field.name];
    if (dto.submit) {
      if (Number(answers.consultationCount) < (stage.requirements.minimumConsultations ?? 3)) errors.push(`Speak to at least ${stage.requirements.minimumConsultations ?? 3} affected people or people working on this problem`);
      if (!team.registeredAt) errors.push("Register your team before submitting its brief");
      if (!members.some(person => normalizeTeamCountry(person.country) === answers.country)) errors.push("The problem country must be a confirmed member's country");
      if (members.some(person => person.email.trim().toLowerCase() === String(answers.contactEmail).trim().toLowerCase())) errors.push("The real-world contact must not be a team member");
    }
    if (errors.length) throw new BadRequestException(errors.join("; "));
    const files = await this.uploads.validateSubmissionDocuments(dto.fileUrls || [], team.id);
    if (!brief) brief = this.manager.create(Brief, { source: "team", submittedByTeamId: team.id, cohortId: team.cohortId, title: "Untitled team brief", description: "", problemStatement: "", expectedOutcomes: "", status: BriefStatus.DRAFT });
    for (const key of ["title", "description", "problemStatement", "expectedOutcomes", "dataDescription", "dataAccess"] as const) if (typeof answers[key] === "string") brief[key] = String(answers[key]);
    brief.problemCountry = typeof answers.country === "string" ? answers.country : null;
    brief.affectedCount = String(answers.affected || ""); brief.whatChanges = brief.expectedOutcomes;
    brief.shareWithTeams = false;
    brief.scoringAnswers = Object.fromEntries(["q1", "q2", "q3", "q4", "q5", "q6", "q7", "q8"].filter(key => typeof answers[key] === "string").map(key => [key, answers[key]]));
    if (dto.submit) {
      const sector = String(answers.sector === "Other" ? answers.otherSector : answers.sector).trim();
      // Serialize sector creation across team and import requests using the unique key.
      const aliases: Record<string, string> = { healthcare: "health", "legal services": "legal", "local government (mmda)": "public service" };
      const normalized = (name: string) => aliases[name.toLowerCase()] || name.toLowerCase();
      const verticals = await this.manager.find(Vertical, { where: { cohortId: team.cohortId } });
      let vertical = verticals.find(item => normalized(item.name) === normalized(sector));
      if (!vertical) {
        await this.manager.createQueryBuilder().insert().into(Vertical).values({ name: sector, cohortId: team.cohortId }).orIgnore().execute();
        vertical = (await this.manager.findOne(Vertical, { where: { cohortId: team.cohortId, name: sector } }))!;
      }
      brief.verticalId = vertical.id;
      const scores = calculateBriefScores({ ...brief.scoringAnswers, q2: answers.q2 === "public_data" ? "good_records" : answers.q2 === "collectable" ? "partial" : String(answers.q2) });
      Object.assign(brief, scores, { priorityScore: scores.fitScore, status: BriefStatus.SUBMITTED, submittedAt: new Date() });
    }
    brief = await this.manager.save(brief);
    if (dto.submit) {
      await this.manager.delete(BriefContact, { briefId: brief.id });
      await this.manager.save(BriefContact, this.manager.create(BriefContact, { briefId: brief.id, name: String(answers.contactName).trim(), email: String(answers.contactEmail).trim().toLowerCase(), role: String(answers.contactRole), phone: String(answers.contactPhone), isPrimary: true }));
    }
    let details = await this.manager.findOne(TeamBriefDetails, { where: { briefId: brief.id } });
    if (!details) details = this.manager.create(TeamBriefDetails, { briefId: brief.id });
    if (details.id) details.history = [...(details.history || []), { answers: details.answers, fileUrls: details.fileUrls, savedAt: new Date().toISOString(), actorId: participantId, status: brief.status }];
    Object.assign(details, { answers, fileUrls: files, submittedBy: participantId, contactVerifiedByStaff: false });
    await this.manager.save(details);
    if (dto.submit) {
      const staff = await this.manager.find(User, { where: [{ role: Role.SUPER_ADMIN, isActive: true }, { role: Role.PROGRAM_MANAGER, isActive: true }], select: ["id"] });
      afterCommit(this, () => this.notifications.createBulk({ recipientIds: staff.map(person => person.id), recipientType: NotificationRecipientType.USER, type: NotificationType.BRIEF_SUBMITTED,
        title: "Team brief awaiting review", body: `${team.name} submitted “${brief!.title}”`, actionUrl: `/staff/briefs/${brief!.id}` }));
    }
    return this.ownBrief(participantId);
  }

  @Transactional()
  async recordResourcesIssued(teamId: string, actorId: string) {
    await this.manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [teamId]);
    const { team, report } = await teamRuleContext(this.manager, teamId);
    await assertProposalPassed(this.manager, team);
    if (!report.canStartChallenge) throw new BadRequestException("The team no longer meets build eligibility checks");
    if (!team.programmeResourcesIssuedAt || team.programmeResourcesBriefId !== team.briefId) await this.manager.update(Team, teamId, { programmeResourcesIssuedAt: new Date(), programmeResourcesIssuedBy: actorId, programmeResourcesBriefId: team.briefId });
    return this.progress(teamId);
  }

  async inactiveTeams(cohortId: string) {
    const candidates = await this.manager.query(`SELECT t.id, t.name, GREATEST(t.challenge_started_at,
      (SELECT max(j.updated_at) FROM journal_entries j WHERE j.team_id=t.id AND j.deleted_at IS NULL),
      (SELECT max(x.updated_at) FROM submissions x JOIN stages s ON s.id=x.stage_id WHERE x.team_id=t.id AND s.workflow_key='build' AND x.deleted_at IS NULL)) AS "lastActivityAt"
      FROM teams t JOIN stages p ON p.cohort_id=t.cohort_id AND p.workflow_key='proposal' AND p.deleted_at IS NULL
      JOIN submissions proposal ON proposal.team_id=t.id AND proposal.stage_id=p.id AND proposal.submitted_at IS NOT NULL AND proposal.deleted_at IS NULL
      WHERE t.cohort_id=$1 AND t.deleted_at IS NULL AND t.status='active' AND proposal.content->>'briefId'=t.brief_id::text
      AND NOT EXISTS(SELECT 1 FROM submissions x JOIN stages s ON s.id=x.stage_id WHERE x.team_id=t.id AND s.workflow_key='build' AND x.submitted_at IS NOT NULL AND x.status<>'rejected' AND x.deleted_at IS NULL)
      AND GREATEST(t.challenge_started_at, (SELECT max(j.updated_at) FROM journal_entries j WHERE j.team_id=t.id AND j.deleted_at IS NULL),
      (SELECT max(x.updated_at) FROM submissions x JOIN stages s ON s.id=x.stage_id WHERE x.team_id=t.id AND s.workflow_key='build' AND x.deleted_at IS NULL)) < now()-interval '14 days'`, [cohortId]);
    const checked = await Promise.all(candidates.map(async (team: { id: string; name: string }) => ({ team, progress: await this.progress(team.id) })));
    return checked.filter(item => item.progress.inactiveFor14Days).map(item => ({ ...item.team, lastActivityAt: item.progress.lastBuildActivityAt }));
  }

  async briefDetails(briefId: string) {
    const details = await this.manager.findOne(TeamBriefDetails, { where: { briefId } });
    if (!details) throw new NotFoundException("Team brief details not found");
    const brief = await this.manager.findOneByOrFail(Brief, { id: briefId });
    const problem = await this.manager.findOne(Stage, { where: { cohortId: brief.cohortId, workflowKey: "problem" } });
    return Object.assign(details, {
      minimumConsultations: problem?.requirements.minimumConsultations ?? 3,
      suitabilityWarnings: briefSuitabilityWarnings(brief),
      suitabilityRevision: details.updatedAt.toISOString(),
    });
  }

  @Transactional()
  async updateBriefContactEmail(briefId: string, dto: UpdateTeamBriefContactEmailDto, actorId: string) {
    const original = await this.manager.findOneBy(Brief, { id: briefId, source: "team" });
    if (!original?.submittedByTeamId) throw new NotFoundException("Team brief not found");
    // Participant submissions and staff reviews lock the team before changing the brief.
    await this.manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [original.submittedByTeamId]);
    const brief = await this.manager.findOne(Brief, {
      where: { id: briefId, source: "team", submittedByTeamId: original.submittedByTeamId },
      lock: { mode: "pessimistic_write" },
    });
    if (!brief) throw new NotFoundException("Team brief not found");
    if (brief.status === BriefStatus.DRAFT) throw new BadRequestException("The team must submit the brief before staff can correct the contact email");

    const details = await this.manager.findOneBy(TeamBriefDetails, { briefId });
    const contactName = typeof details?.answers.contactName === "string" ? details.answers.contactName.trim() : "";
    if (!details || !contactName) throw new NotFoundException("No real-world contact has been recorded for this brief");
    if (details.updatedAt.toISOString() !== dto.revision) {
      throw new ConflictException("The brief has changed. Reopen the email editor and check the latest details.");
    }

    const primary = await this.manager.findOneBy(BriefContact, { briefId, isPrimary: true });
    if (primary && primary.name.trim().toLowerCase() !== contactName.toLowerCase()) {
      throw new ConflictException("The primary contact differs from the contact named on the brief");
    }
    const email = dto.email;
    const oldEmail = typeof details.answers.contactEmail === "string" ? details.answers.contactEmail : null;
    if (oldEmail === email && primary?.email === email) return { contactEmail: email };

    const member = await this.manager.findOne(TeamMember, {
      where: { teamId: original.submittedByTeamId, status: TeamMemberStatus.CONFIRMED, participant: { email } },
    });
    if (member) throw new BadRequestException("The real-world contact must not be a team member");
    const duplicate = await this.manager.findOne(BriefContact, { where: { briefId, email }, withDeleted: true });
    if (duplicate && duplicate.id !== primary?.id) {
      throw new ConflictException("This email is already recorded for another contact on this brief");
    }

    const contact = primary ?? this.manager.create(BriefContact, {
      briefId,
      name: contactName,
      role: typeof details.answers.contactRole === "string" ? details.answers.contactRole : undefined,
      phone: typeof details.answers.contactPhone === "string" ? details.answers.contactPhone : undefined,
      isPrimary: true,
    });
    contact.email = email;
    await this.manager.save(BriefContact, contact);
    await this.manager.update(TeamBriefDetails, details.id, { answers: { ...details.answers, contactEmail: email } });
    await this.manager.save(AuditLog, this.manager.create(AuditLog, {
      actorId, action: AuditAction.UPDATE, entityType: "Brief", entityId: briefId, entityName: brief.title,
      description: "Corrected team brief contact email",
      before: { contactEmail: oldEmail }, after: { contactEmail: email },
    }));
    return { contactEmail: email };
  }

  @Transactional()
  async reviewBrief(briefId: string, dto: ReviewTeamBriefDto, reviewerId: string) {
    let brief = await this.manager.findOne(Brief, { where: { id: briefId, source: "team" } });
    if (!brief?.submittedByTeamId) throw new NotFoundException("Team brief not found");
    // Match participant-save and assignment lock order: team, then brief.
    await this.manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [brief.submittedByTeamId]);
    await this.manager.query("SELECT id FROM briefs WHERE id=$1 FOR UPDATE", [briefId]);
    brief = (await this.manager.findOne(Brief, { where: { id: briefId } }))!;
    if (![BriefStatus.SUBMITTED, BriefStatus.IN_REVIEW].includes(brief.status)) throw new BadRequestException("This brief is not awaiting review");
    if (!dto.feedback.trim()) throw new BadRequestException("A review reason is required");
    const details = await this.briefDetails(briefId);
    const { team, members } = await teamRuleContext(this.manager, brief.submittedByTeamId!);
    let suitabilityException: { fitScore: number | null; scoreOverride: string | null; warnings: string[] } | undefined;
    if (dto.action === "approved") {
      const errors = validateProgrammeForm(TEAM_BRIEF_FIELDS, details.answers, true);
      if (Number(details.answers.consultationCount) < details.minimumConsultations) errors.push(`At least ${details.minimumConsultations} real-world consultations are required`);
      if (!(details.answers.contactSupport === "Yes" && details.answers.contactReviewed === "Yes") && !dto.contactVerified) errors.push("The contact must support the team and verify the answers, or staff must confirm verification on a call");
      if (team.status === TeamStatus.DISQUALIFIED || team.briefPreference !== TeamBriefPreference.OWN || (team.briefId && team.briefId !== briefId)) errors.push("The originating team is no longer eligible for this brief");
      if (!members.some(person => normalizeTeamCountry(person.country) === brief.problemCountry)) errors.push("The problem country must still be represented on the team");
      if (errors.length) throw new BadRequestException(errors.join("; "));
      const warnings = details.suitabilityWarnings;
      if (dto.acknowledgedSuitabilityRevision && (dto.acknowledgedSuitabilityRevision !== details.suitabilityRevision || !warnings.length)) {
        throw new ConflictException("The brief review has changed. Reload it and check the latest evidence before approving.");
      }
      if (warnings.length) {
        if (!dto.acknowledgedSuitabilityRevision) {
          throw new BadRequestException([...warnings, "Acknowledge the suitability warnings and explain your decision to approve."].join(" "));
        }
        suitabilityException = { fitScore: brief.fitScore ?? null, scoreOverride: brief.scoreOverride ?? null, warnings };
      }
      brief.approvedAt = new Date();
      await this.manager.update(Brief, briefId, { status: BriefStatus.APPROVED, approvedAt: brief.approvedAt });
      await this.manager.update(Team, team.id, { briefId, problemChosenAt: new Date(), competitionCountry: brief.problemCountry!, challengeStartedAt: null, status: TeamStatus.FORMING });
      brief.teamsCount = 1;
      if (brief.verticalId) await this.manager.increment(Vertical, { id: brief.verticalId }, "briefCount", 1);
    }
    details.history = [...(details.history || []), { action: dto.action, feedback: dto.feedback.trim(), reviewerId, reviewedAt: new Date().toISOString(), contactVerified: dto.contactVerified === true, ...(suitabilityException && { suitabilityException }) }];
    brief.status = dto.action as BriefStatus; brief.reviewFeedback = dto.feedback.trim(); brief.reviewedBy = reviewerId; brief.reviewedAt = new Date();
    if (["rejected", "revision_requested"].includes(dto.action)) {
      const stage = await this.manager.findOneBy(Stage, { cohortId: team.cohortId, workflowKey: "problem" });
      if (stage) await grantStageCorrection(this.manager, team, stage, reviewerId);
    }
    details.contactVerifiedByStaff = dto.contactVerified === true;
    await this.manager.save(details); await this.manager.save(brief);
    afterCommit(this, () => this.notifications.createBulk({ recipientIds: members.map(person => person.id), recipientType: NotificationRecipientType.PARTICIPANT, type: NotificationType.BRIEF_STATUS_CHANGED,
      title: `Team brief ${dto.action.replace(/_/g, " ")}`, body: dto.feedback.trim(), actionUrl: "/participant/submissions" }));
    afterCommit(this, () => this.cache?.del(this.cache.buildKey(CACHE_KEYS.BRIEFS_BY_COHORT, brief!.cohortId, "approved-pool-v2")));
    return brief;
  }
}
