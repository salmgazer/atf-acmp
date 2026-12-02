import "reflect-metadata";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import * as path from "path";
import { TEAM_WORKFLOW_STEPS } from "@acmp/shared";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Team, TeamMember, TeamMemberStatus, TeamRole, TeamStatus } from "@/database/entities/team.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Participant, ParticipantPreference } from "@/database/entities/participant.entity";
import { Stage, Submission, SubmissionStatus } from "@/database/entities/stage.entity";
import { TeamsService } from "@/modules/teams/teams.service";
import { MatchingService } from "@/modules/matching/matching.service";
import { BriefsService } from "@/modules/briefs/briefs.service";
import { resolveTeamStageTiming } from "@/common/services/team-stage-timing";

const url = process.env.ACMP_TEST_DATABASE_URL;
(url ? describe : describe.skip)("Team lead brief rejection and reallocation", () => {
  let db: DataSource, teams: TeamsService, matching: MatchingService, catalogue: BriefsService;
  let cohort: Cohort, team: Team, brief: Brief, lead: Participant, member: Participant;
  const cache = new Map<string, unknown>();
  beforeAll(async () => {
    const address = new URL(url!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(address.pathname) || !["localhost", "127.0.0.1", "postgres"].includes(address.hostname)) throw new Error("Disposable local regression database required");
    db = await new DataSource({ type: "postgres", url, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations();
    teams = Object.assign(Object.create(TeamsService.prototype), { teamRepository: db.getRepository(Team), memberRepository: db.getRepository(TeamMember), briefRepository: db.getRepository(Brief) });
    matching = new MatchingService({ get: async (key: string) => cache.get(key), set: async (key: string, value: unknown) => cache.set(key, value), del: async (key: string) => cache.delete(key) } as any, db.getRepository(Team), db.getRepository(Brief), db.getRepository(Cohort), db.getRepository(ParticipantPreference));
    catalogue = Object.assign(Object.create(BriefsService.prototype), { briefRepository: db.getRepository(Brief) });
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(async () => {
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE, stageTimingMode: "rolling", rollingStartedAt: new Date(), formationOpen: true });
    brief = await problem();
    team = await db.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID(), briefId: brief.id, registeredAt: new Date(), problemChosenAt: new Date(), competitionCountry: "Ghana" });
    [lead, member] = await Promise.all([person(), person()]);
    for (const [index, participant] of [lead, member, await person()].entries()) await db.getRepository(TeamMember).save({ teamId: team.id, participantId: participant.id, status: TeamMemberStatus.CONFIRMED, role: index ? TeamRole.MEMBER : TeamRole.LEAD });
    await db.getRepository(Brief).update(brief.id, { teamsCount: 1 });
  });
  afterEach(async () => { await db.getRepository(Cohort).softDelete(cohort.id); });
  async function person() { return db.getRepository(Participant).save({ cohortId: cohort.id, participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Participant", country: "Ghana", status: "ready" as any, onboardingComplete: true }); }
  async function problem() { return db.getRepository(Brief).save({ cohortId: cohort.id, title: "Synthetic partner problem", description: "A test description", problemStatement: "Test problem", expectedOutcomes: "A test solution", problemCountry: "Ghana", status: BriefStatus.APPROVED, maxTeams: 5 }); }
  async function stages() {
    let previous: string | null = null; const result: Stage[] = [];
    for (const step of TEAM_WORKFLOW_STEPS) {
      const stage = await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: step.key, name: step.name, number: step.number, deadline: new Date('2040-01-01Z'), previousStageId: previous, allowedDays: ['team', 'evaluation'].includes(step.key) ? null : 7 });
      result.push(stage); previous = stage.id;
    }
    return result;
  }
  const reject = (actor = lead.id, note = "Our team has no experience in this problem's sector.", id = brief.id) => teams.rejectAssignedBrief(team.id, id, note, actor);

  it("atomically records the lead's reason, releases capacity and cancels pending notices without removing the team or registration", async () => {
    await db.query("INSERT INTO brief_assignment_notices(team_id,brief_id,participant_id,assignment_key) VALUES($1,$2,$3,'test')", [team.id, brief.id, lead.id]);
    const result = await reject(lead.id, "  Our team needs a different problem domain.  ");
    expect(result).toMatchObject({ briefId: null, problemChosenAt: null, registeredAt: team.registeredAt, status: TeamStatus.FORMING, competitionCountry: "Ghana" });
    expect(result.members).toHaveLength(3);
    expect((await db.getRepository(Brief).findOneByOrFail({ id: brief.id })).teamsCount).toBe(0);
    expect(await db.query("SELECT reason,rejected_by FROM team_brief_rejections WHERE team_id=$1", [team.id])).toEqual([{ reason: "Our team needs a different problem domain.", rejected_by: lead.id }]);
    expect(await db.query("SELECT status FROM brief_assignment_notices WHERE team_id=$1", [team.id])).toEqual([{ status: "cancelled" }]);
  });

  it.each([TeamRole.MEMBER, TeamRole.CO_LEAD])("does not allow a confirmed %s to reject", async role => {
    await db.getRepository(TeamMember).update({ teamId: team.id, participantId: member.id }, { role });
    await expect(reject(member.id)).rejects.toThrow("Only the confirmed team lead");
    expect((await teams.findOne(team.id)).briefId).toBe(brief.id);
  });
  it("does not allow pending leads, another team's lead or a soft-deleted lead", async () => {
    await db.getRepository(TeamMember).update({ teamId: team.id, participantId: lead.id }, { status: TeamMemberStatus.PENDING });
    await expect(reject()).rejects.toThrow("confirmed team lead");
    await db.getRepository(TeamMember).update({ teamId: team.id, participantId: lead.id }, { status: TeamMemberStatus.CONFIRMED });
    await expect(reject((await person()).id)).rejects.toThrow("confirmed team lead");
    await db.getRepository(Participant).softDelete(lead.id);
    await expect(reject()).rejects.toThrow("confirmed team lead");
  });
  it("requires a substantive trimmed reason and the exact current brief ID", async () => {
    for (const note of ["", "          ", "No", 'x'.repeat(2001)]) await expect(reject(lead.id, note)).rejects.toThrow("10–2000");
    await expect(reject(lead.id, "This is the wrong problem for our team.", randomUUID())).rejects.toThrow("assignment changed");
    expect((await teams.findOne(team.id)).briefId).toBe(brief.id);
    expect(await db.query("SELECT id FROM team_brief_rejections WHERE team_id=$1", [team.id])).toHaveLength(0);
  });
  it("keeps draft answers and rolling history while locking stages that require an assigned brief", async () => {
    const sequence = await stages();
    const draft = await db.getRepository(Submission).save({ teamId: team.id, stageId: sequence[2].id, content: { briefId: brief.id, summary: "Preserve these draft answers" }, status: SubmissionStatus.DRAFT });
    const before = await resolveTeamStageTiming(db.manager, await teams.findOne(team.id));
    expect(before.get(sequence[2].id)?.unlocked).toBe(true);
    await reject();
    const after = await resolveTeamStageTiming(db.manager, await teams.findOne(team.id));
    expect(after.get(sequence[1].id)?.dueAt).toBe(before.get(sequence[1].id)?.dueAt);
    expect(after.get(sequence[1].id)?.completedAt).toBeNull();
    expect(after.get(sequence[2].id)?.unlocked).toBe(false);
    expect((await db.getRepository(Submission).findOneByOrFail({ id: draft.id })).content).toEqual(draft.content);
  });
  it("blocks rejection after submitted work, preserving the submission and assignment", async () => {
    const sequence = await stages();
    const submission = await db.getRepository(Submission).save({ teamId: team.id, stageId: sequence[2].id, content: { briefId: brief.id }, submittedAt: new Date(), status: SubmissionStatus.PENDING_APPROVAL });
    await expect(reject()).rejects.toThrow("already submitted work");
    expect((await teams.findOne(team.id)).briefId).toBe(brief.id);
    expect(await db.getRepository(Submission).findOneByOrFail({ id: submission.id })).toMatchObject({ submittedAt: submission.submittedAt });
  });
  it("blocks own briefs, started challenges, disqualified teams and archived cohorts", async () => {
    await db.getRepository(Brief).update(brief.id, { source: "team", submittedByTeamId: team.id });
    await expect(reject()).rejects.toThrow("own brief");
    await db.getRepository(Brief).update(brief.id, { source: "partner", submittedByTeamId: null as any });
    for (const status of [TeamStatus.ACTIVE, TeamStatus.DISQUALIFIED]) {
      await db.getRepository(Team).update(team.id, { status }); await expect(reject()).rejects.toThrow("challenge has started");
    }
    await db.getRepository(Team).update(team.id, { status: TeamStatus.FORMING });
    await db.getRepository(Cohort).update(cohort.id, { status: CohortStatus.ARCHIVED });
    await expect(reject()).rejects.toThrow("active cohort");
  });
  it("handles duplicate simultaneous requests exactly once and exposes readable staff history", async () => {
    const results = await Promise.allSettled([reject(), reject()]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const history = await teams.briefRejections(team.id, randomUUID(), "program_manager");
    expect(history).toMatchObject({ assignedBriefId: null, canReject: false, isTeamLead: false, items: [{ briefId: brief.id, briefTitle: brief.title, rejectedBy: lead.id, reason: expect.any(String) }] });
    expect((await db.getRepository(Brief).findOneByOrFail({ id: brief.id })).teamsCount).toBe(0);
  });
  it("excludes rejected briefs from the team's catalogue, auto preview, overrides and manual reassignment", async () => {
    const alternative = await problem();
    await reject();
    expect((await catalogue.findApproved(cohort.id, undefined, undefined, member.id)).map(item => item.id)).toEqual([alternative.id]);
    expect((await catalogue.findAll({ cohortId: cohort.id }, member.id)).data.map(item => item.id)).toEqual([alternative.id]);
    const preview = await matching.runMatching(cohort.id, { teamIds: [team.id] });
    expect(preview.matches.map(item => item.briefId)).toEqual([alternative.id]);
    const result = await matching.finalizeMatching(cohort.id, { previewId: preview.previewId, overrides: [{ teamId: team.id, briefId: brief.id }] });
    expect(result.assignedCount).toBe(0); expect(result.errors.join()).toContain("rejected that brief");
    await expect(teams.assignBrief(team.id, brief.id)).rejects.toThrow("rejected that brief");
    await teams.assignBrief(team.id, alternative.id);
    expect((await teams.findOne(team.id)).briefId).toBe(alternative.id);
  });
  it("reports rejected-only alternatives clearly and lets other teams use the released brief", async () => {
    await reject();
    const preview = await matching.runMatching(cohort.id, { teamIds: [team.id] });
    expect(preview.matches).toEqual([]);
    expect(preview.unmatchedReasons?.[0].reason).toContain("rejected all");
    const other = await db.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID() });
    const participant = await person();
    await db.getRepository(TeamMember).save({ teamId: other.id, participantId: participant.id, status: TeamMemberStatus.CONFIRMED });
    await teams.assignBrief(other.id, brief.id);
    expect((await teams.findOne(other.id)).briefId).toBe(brief.id);
  });
  it("offers the action only to the current lead and detects stale preview signatures after rejection history changes", async () => {
    expect(await teams.briefRejections(team.id, lead.id, "participant")).toMatchObject({ canReject: true, isTeamLead: true });
    expect(await teams.briefRejections(team.id, member.id, "participant")).toMatchObject({ canReject: false, isTeamLead: false });
    await teams.unassignBrief(team.id);
    const preview = await matching.runMatching(cohort.id, { teamIds: [team.id] });
    const alternate = await problem(); await teams.assignBrief(team.id, alternate.id); await reject(lead.id, "The alternative is not suitable either.", alternate.id);
    const result = await matching.finalizeMatching(cohort.id, { previewId: preview.previewId });
    expect(result.assignedCount).toBe(0); expect(result.errors.join()).toContain("rejected briefs changed");
  });
});
