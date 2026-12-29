import { Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { normalizeTeamCountry } from "@acmp/shared";
import { Team } from "@/database/entities/team.entity";
import { Participant } from "@/database/entities/participant.entity";
import { Evaluation } from "@/database/entities/evaluation.entity";
import { Stage, Submission } from "@/database/entities/stage.entity";
import { Cohort, LeaderboardConfig } from "@/database/entities/cohort.entity";
import { Vertical } from "@/database/entities/vertical.entity";
import { Brief } from "@/database/entities/brief.entity";
import { publicReviewText } from "@/common/services/public-review-text";
import { releasedForSubmission } from "@/common/services/evaluation-publication";
import { LeaderboardQueryDto, LeaderboardEntry, LeaderboardResponse, LeaderboardExportEntry } from "./dto/leaderboard.dto";

@Injectable()
export class LeaderboardService {
  constructor(
    @InjectRepository(Team) private teamRepo: Repository<Team>,
    @InjectRepository(Participant) private participantRepo: Repository<Participant>,
    @InjectRepository(Evaluation) private evaluationRepo: Repository<Evaluation>,
    @InjectRepository(Stage) private stageRepo: Repository<Stage>,
    @InjectRepository(Cohort) private cohortRepo: Repository<Cohort>,
    @InjectRepository(Vertical) private verticalRepo: Repository<Vertical>,
    @InjectRepository(Brief) private briefRepo: Repository<Brief>,
  ) {}

  async getLeaderboard(query: LeaderboardQueryDto, isAdmin = false): Promise<LeaderboardResponse> {
    const { cohortId, stageId, verticalId, country, limit = 50, offset = 0 } = query;
    const cohort = await this.cohortRepo.findOne({ where: { id: cohortId } });
    if (!cohort) throw new NotFoundException("Cohort not found");
    const config = cohort.leaderboardConfig || {};
    const isPublic = config.isPublic ?? false, showScores = isAdmin || (config.showScores ?? true);
    const stages = await this.stageRepo.find({ where: { cohortId }, order: { number: "ASC", id: "ASC" } });
    const historicalStages = isAdmin || isPublic ? await this.evaluationRepo.createQueryBuilder("e")
      .select("e.stageId", "stageId").where("e.cohortId = :cohortId", { cohortId })
      .andWhere("e.publishedResult IS NOT NULL").groupBy("e.stageId").getRawMany<{ stageId: string }>() : [];
    const historicalIds = new Set(historicalStages.map(s => s.stageId));
    const evaluatedStages = stages.filter(s => historicalIds.has(s.id) || s.requiresAiEvaluation || s.evaluationCriteria?.length || ["proposal", "warmup", "build"].includes(s.workflowKey || ""));
    if (stageId && !evaluatedStages.some(s => s.id === stageId)) throw new NotFoundException("Evaluated stage not found in this cohort");
    const response: LeaderboardResponse = {
      entries: [], countries: (cohort.countries || []).map(normalizeTeamCountry).filter(Boolean), stages: evaluatedStages.map(s => ({ id: s.id, name: isAdmin ? s.name : publicReviewText(s.name) || s.name, number: s.number })),
      meta: { total: 0, totalTeams: 0, rankedTeams: 0, limit, offset, cohortId, cohortName: cohort.name,
        isPublic, showScores: !isAdmin && !isPublic ? false : showScores, rankingState: stageId ? "stage" : "overall_pending" },
      filters: { verticalId, country, stageId, search: query.search },
    };
    if (!isAdmin && !isPublic) return response;

    const qb = this.teamRepo.createQueryBuilder("team")
      .leftJoinAndSelect("team.brief", "brief").leftJoinAndSelect("brief.vertical", "vertical")
      .where("team.cohortId = :cohortId", { cohortId }).andWhere("team.status <> :disqualified", { disqualified: "disqualified" });
    if (verticalId) qb.andWhere("brief.verticalId = :verticalId", { verticalId });
    const teams = await qb.getMany();
    if (!teams.length) return response;
    const teamIds = teams.map(t => t.id);
    const membership = await this.participantRepo.createQueryBuilder("p")
      .innerJoin("team_members", "m", "m.participant_id = p.id AND m.status = :confirmed AND m.deleted_at IS NULL", { confirmed: "confirmed" })
      .select("m.team_id", "teamId").addSelect("p.country", "country").addSelect("COUNT(*)", "count")
      .where("m.team_id IN (:...teamIds)", { teamIds }).andWhere("p.cohortId = :cohortId", { cohortId })
      .groupBy("m.team_id").addGroupBy("p.country").getRawMany();
    const countries = new Map<string, Map<string, number>>();
    for (const m of membership) {
      if (!countries.has(m.teamId)) countries.set(m.teamId, new Map());
      const name = normalizeTeamCountry(m.country) || "";
      const counts = countries.get(m.teamId)!;
      counts.set(name, (counts.get(name) || 0) + Number(m.count));
    }
    const teamCountry = (team: Team) => normalizeTeamCountry(team.competitionCountry) || [...(countries.get(team.id) || new Map<string, number>())].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || null;
    response.countries = [...new Set([...response.countries, ...teams.map(teamCountry)].filter((c): c is string => !!c))].sort();
    const scopedTeams = teams.filter(t => !country || teamCountry(t) === normalizeTeamCountry(country));
    response.meta.totalTeams = scopedTeams.length;
    // Overall weights/formula are deliberately not inferred from legacy stage weights.
    if (!stageId || !scopedTeams.length) return response;

    const ids = scopedTeams.map(t => t.id);
    const stored = await this.evaluationRepo.createQueryBuilder("e")
      .select(["e.id", "e.teamId", "e.stageId", "e.cohortId", "e.publishedResult"])
      .where("e.teamId IN (:...ids)", { ids }).andWhere("e.cohortId = :cohortId", { cohortId })
      .andWhere("e.stageId IN (:...stageIds)", { stageIds: evaluatedStages.map(s => s.id) })
      .andWhere("e.publishedResult IS NOT NULL").getMany();
    const submissions = await this.teamRepo.manager.createQueryBuilder(Submission, "s")
      .select(["s.id AS id", 's.teamId AS "teamId"', 's.stageId AS "stageId"', "s.version AS version"])
      .addSelect("jsonb_build_object('briefId', s.content->'briefId')", "content")
      .where("s.teamId IN (:...ids)", { ids }).getRawMany<Submission>();
    const bySubmission = new Map(submissions.map(s => [`${s.teamId}:${s.stageId}`, s]));
    const byEvaluation = new Map(stored.map(e => [`${e.teamId}:${e.stageId}`, e]));
    const entries: LeaderboardEntry[] = scopedTeams.map(team => {
      const teamCountries = countries.get(team.id) || new Map<string, number>();
      const stageScores = evaluatedStages.map(stage => {
        const e = byEvaluation.get(`${team.id}:${stage.id}`), sub = bySubmission.get(`${team.id}:${stage.id}`);
        const published = e?.publishedResult;
        const value = published?.finalScore;
        const valid = published && published.teamId === team.id && published.stageId === stage.id && sub &&
          releasedForSubmission(e, sub, team, stage) && value !== null && value !== undefined && value !== "" &&
          Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 100;
        return { stageId: stage.id, stageName: isAdmin ? stage.name : publicReviewText(stage.name) || stage.name, score: valid ? Math.round(Number(value) * 100) / 100 : null };
      });
      const score = stageScores.find(s => s.stageId === stageId)!.score;
      const publication = byEvaluation.get(`${team.id}:${stageId}`)?.publishedResult?.publishedAt;
      return { rank: null, teamId: team.id, teamName: team.name, verticalId: team.brief?.verticalId || "",
        verticalName: team.brief?.vertical?.name || "Unassigned", country: teamCountry(team),
        memberCount: [...teamCountries.values()].reduce((sum,n) => sum + n, 0), finalScore: score,
        resultStatus: score == null ? "awaiting_result" : "ranked", stageScores,
        evaluatedAt: score != null && publication && Number.isFinite(Date.parse(publication)) ? new Date(publication).toISOString() : null };
    });
    // IDs provide stable display order only. Neither names nor evaluation dates break a score tie.
    entries.sort((a,b) => (b.finalScore ?? -1) - (a.finalScore ?? -1) || a.teamId.localeCompare(b.teamId));
    let previousScore: number | null = null, previousRank = 0, ranked = 0;
    for (const entry of entries) {
      if (entry.finalScore == null) continue;
      ranked++;
      entry.rank = entry.finalScore === previousScore ? previousRank : ranked;
      previousScore = entry.finalScore; previousRank = entry.rank;
    }
    response.meta.rankedTeams = ranked;
    // Search narrows the view after ranking, so finding a team never changes its position.
    const search = query.search?.trim().toLocaleLowerCase();
    const filtered = entries.filter(e => !search || e.teamName.toLocaleLowerCase().includes(search));
    response.meta.total = filtered.length;
    response.entries = filtered.slice(offset, offset + limit).map(e => showScores ? e : {
      ...e, finalScore: null, stageScores: e.stageScores.map(s => ({ ...s, score: null })),
    });
    return response;
  }

  async getTeamRank(cohortId: string, teamId: string, isAdmin = false, stageId?: string, scope: {country?: string; verticalId?: string} = {}) {
    const board = await this.getLeaderboard({ cohortId, stageId, ...scope, limit: Number.MAX_SAFE_INTEGER, offset: 0 }, isAdmin);
    const entry = board.entries.find(e => e.teamId === teamId);
    return { country: entry?.country ?? null, rank: entry?.rank ?? null, totalTeams: board.meta.rankedTeams, finalScore: entry?.finalScore ?? null,
      resultStatus: board.meta.rankingState === "overall_pending" ? "overall_pending" : entry?.resultStatus ?? "awaiting_result" };
  }

  async exportLeaderboard(query: LeaderboardQueryDto): Promise<LeaderboardExportEntry[]> {
    const board = await this.getLeaderboard({ ...query, limit: Number.MAX_SAFE_INTEGER, offset: 0 }, true);
    return board.entries.map(entry => ({ rank: entry.rank ?? "Not ranked", teamName: entry.teamName,
      vertical: entry.verticalName, country: entry.country || "N/A", memberCount: entry.memberCount,
      finalScore: entry.finalScore ?? "Awaiting published result", ...Object.fromEntries(entry.stageScores.map(s => [s.stageName, s.score ?? "Awaiting published result"])) }));
  }

  async getLeaderboardConfig(cohortId: string) {
    const cohort = await this.cohortRepo.findOne({ where: { id: cohortId } });
    if (!cohort) throw new NotFoundException("Cohort not found");
    const config = cohort.leaderboardConfig || {};
    return { isPublic: config.isPublic ?? false, showScores: config.showScores ?? true, contributingStageIds: config.contributingStageIds ?? [] };
  }

  async updateLeaderboardConfig(cohortId: string, config: { isPublic?: boolean; showScores?: boolean; contributingStageIds?: string[] }): Promise<void> {
    const cohort = await this.cohortRepo.findOne({ where: { id: cohortId } });
    if (!cohort) throw new NotFoundException("Cohort not found");
    const current: LeaderboardConfig = cohort.leaderboardConfig || {};
    await this.cohortRepo.update(cohortId, { leaderboardConfig: { ...current, ...config } });
  }
}
