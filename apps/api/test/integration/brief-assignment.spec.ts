import "reflect-metadata";
import { DataSource, Not } from "typeorm";
import { randomUUID } from "crypto";
import * as path from "path";
import { TEAM_WORKFLOW_STEPS } from "@acmp/shared";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Team, TeamMember, TeamMemberStatus, TeamRole, TeamStatus } from "@/database/entities/team.entity";
import { Participant, ParticipantPreference } from "@/database/entities/participant.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Stage } from "@/database/entities/stage.entity";
import { MatchingService } from "@/modules/matching/matching.service";
import { TeamsService } from "@/modules/teams/teams.service";
import { resolveTeamStageTiming } from "@/common/services/team-stage-timing";

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Brief allocation transaction and workflow safety", () => {
  let db: DataSource, cohort: Cohort, matching: MatchingService, manual: TeamsService;
  const cache = new Map<string, unknown>();
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["localhost", "127.0.0.1", "postgres"].includes(url.hostname)) throw new Error("Disposable local regression database required");
    db = new DataSource({ type: "postgres", url: databaseUrl, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")], synchronize: false });
    await db.initialize(); await db.runMigrations();
    matching = new MatchingService({ get: async (key: string) => cache.get(key), set: async (key: string, value: unknown) => { cache.set(key, value); }, del: async (key: string) => { cache.delete(key); } } as any, db.getRepository(Team), db.getRepository(Brief), db.getRepository(Cohort), db.getRepository(ParticipantPreference));
    manual = Object.assign(Object.create(TeamsService.prototype), { teamRepository: db.getRepository(Team), memberRepository: db.getRepository(TeamMember), briefRepository: db.getRepository(Brief) });
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(async () => { cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE, stageTimingMode: "rolling", formationOpen: true, rollingStartedAt: new Date() }); });
  afterEach(async () => { if (cohort) await db.getRepository(Cohort).softDelete(cohort.id); });
  const problem = () => db.getRepository(Brief).save({ cohortId: cohort.id, title: "Synthetic brief", description: "Synthetic problem description", problemStatement: "Synthetic problem", expectedOutcomes: "Synthetic application", status: BriefStatus.APPROVED, problemCountry: "Ghana", maxTeams: 1 });
  async function team() {
    const item = await db.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID(), registeredAt: new Date(), competitionCountry: "Ghana" });
    for (const index of [0, 1, 2]) {
      const person = await db.getRepository(Participant).save({ cohortId: cohort.id, participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Member", country: "Ghana", onboardingComplete: true, learningHalfwayReached: true, builderConfirm: false, developmentExperience: false, testingExperience: false, deploymentExperience: false, fieldOfStudy: "Medicine" });
      await db.getRepository(ParticipantPreference).save({ participantId: person.id, matchingProfileCompletedAt: new Date(), firstChoiceSector: "health" });
      await db.getRepository(TeamMember).save({ teamId: item.id, participantId: person.id, status: TeamMemberStatus.CONFIRMED, role: index ? TeamRole.MEMBER : TeamRole.LEAD });
    }
    return item;
  }
  it("assigns teams with no confirmed builders and starts proposal time from actual problem completion", async () => {
    const item = await team(), brief = await problem();
    let previous: string | null = null;
    const stages: Stage[] = [];
    for (const step of TEAM_WORKFLOW_STEPS) {
      const stage = await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: step.key, number: step.number, name: step.name, previousStageId: previous, allowedDays: ["team", "evaluation"].includes(step.key) ? null : 7, deadline: new Date("2000-01-01Z") });
      stages.push(stage); previous = stage.id;
    }
    const preview = await matching.runMatching(cohort.id);
    expect(preview.matches).toHaveLength(1);
    expect(await matching.finalizeMatching(cohort.id, { previewId: preview.previewId })).toEqual({ assignedCount: 1, errors: [] });
    const assigned = await db.getRepository(Team).findOneByOrFail({ id: item.id });
    expect(assigned).toMatchObject({ briefId: brief.id, registeredAt: item.registeredAt, competitionCountry: "Ghana", challengeStartedAt: null });
    const timing = await resolveTeamStageTiming(db.manager, assigned);
    const proposal = stages.find(stage => stage.workflowKey === "proposal")!;
    expect(timing.get(proposal.id)).toMatchObject({ unlocked: true, startedAt: assigned.problemChosenAt!.toISOString(), dueAt: new Date(assigned.problemChosenAt!.getTime() + 7 * 86400000).toISOString() });
    expect((await matching.runMatching(cohort.id)).matches).toEqual([]);
  });
  it("protects capacity against simultaneous manual and automated assignments", async () => {
    const automatic = await team(), handpicked = await team(), brief = await problem();
    const preview = await matching.runMatching(cohort.id, { teamIds: [automatic.id] });
    await Promise.allSettled([matching.finalizeMatching(cohort.id, { previewId: preview.previewId }), manual.assignBrief(handpicked.id, brief.id)]);
    expect(await db.getRepository(Team).countBy({ briefId: brief.id, status: Not(TeamStatus.DISQUALIFIED) })).toBe(1);
    expect((await db.getRepository(Brief).findOneByOrFail({ id: brief.id })).teamsCount).toBe(1);
  });
  it("finalizes a whole batch sharing one brief without treating earlier assignments as stale brief edits", async () => {
    await team(); await team(); await team(); const brief = await problem();
    await db.getRepository(Brief).update(brief.id, { maxTeams: 3 });
    const preview = await matching.runMatching(cohort.id);
    expect(preview.matches).toHaveLength(3);
    expect(await matching.finalizeMatching(cohort.id, { previewId: preview.previewId })).toEqual({ assignedCount: 3, errors: [] });
    expect(await db.getRepository(Team).countBy({ briefId: brief.id })).toBe(3);
    expect((await db.getRepository(Brief).findOneByOrFail({ id: brief.id })).teamsCount).toBe(3);
    expect(await db.query("SELECT n.id FROM brief_assignment_notices n JOIN teams t ON t.id=n.team_id WHERE t.cohort_id=$1", [cohort.id])).toHaveLength(9);
  });
  it("returns current roster errors without assigning undersized teams", async () => {
    const item = await team(); await problem(); const preview = await matching.runMatching(cohort.id);
    const members = await db.getRepository(TeamMember).findBy({ teamId: item.id });
    await db.getRepository(TeamMember).delete(members[0].id);
    const result = await matching.finalizeMatching(cohort.id, { previewId: preview.previewId });
    expect(result).toMatchObject({ assignedCount: 0, errors: [expect.stringContaining("confirmed members")] });
    expect((await db.getRepository(Team).findOneByOrFail({ id: item.id })).briefId).toBeNull();
  });
  it("reuses capacity from disqualified teams consistently and does not revive them through manual assignment", async () => {
    const removed = await team(), eligible = await team(), brief = await problem();
    await db.getRepository(Team).update(removed.id, { status: TeamStatus.DISQUALIFIED, briefId: brief.id });
    await db.getRepository(Brief).update(brief.id, { teamsCount: 1 });
    expect((await matching.getBriefCapacities(cohort.id))[0]).toMatchObject({ currentTeams: 0, availableSlots: 1 });
    const preview = await matching.runMatching(cohort.id);
    expect(preview.matches.map(match => match.teamId)).toEqual([eligible.id]);
    await matching.finalizeMatching(cohort.id, { previewId: preview.previewId });
    expect((await db.getRepository(Brief).findOneByOrFail({ id: brief.id })).teamsCount).toBe(1);
    await expect(manual.assignBrief(removed.id, brief.id)).rejects.toThrow("Disqualified teams");
  });
  it("requires the exact reviewed preview after simultaneous preview runs", async () => {
    const item = await team(); await problem();
    const previews = await Promise.all([matching.runMatching(cohort.id), matching.runMatching(cohort.id)]);
    const current = (await matching.getMatchingPreview(cohort.id))!;
    const replaced = previews.find(preview => preview.previewId !== current.previewId)!;
    await expect(matching.finalizeMatching(cohort.id, { previewId: replaced.previewId })).rejects.toThrow("preview has changed");
    expect((await db.getRepository(Team).findOneByOrFail({ id: item.id })).briefId).toBeNull();
  });
});
