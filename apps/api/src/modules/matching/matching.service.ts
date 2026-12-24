import { enqueueBriefAssignmentNotices } from "@/common/services/brief-assignment-notices";
import { finishBriefCorrectionAssignment } from "@/common/services/brief-correction-notices";
import { assertBriefNotRejected, rejectedBriefsForTeams } from "@/common/services/brief-rejections";
import { isPoolBrief } from "@/common/services/team-workflow";
import { briefCountry, confirmedTeamCountries, isBriefCountryAllowed } from "@/common/services/brief-country-access";
import { TeamBriefPreference } from "@acmp/shared";
import { createHash, randomUUID } from "crypto";
import { solveBriefAssignment } from "./brief-assignment-solver";
import { assignmentTeamIssue, effectiveBriefCapacity, matchingSectorForVertical } from "./brief-assignment-rules";
import { Inject } from "@nestjs/common";
import { CACHE_MANAGER, Cache } from "@nestjs/cache-manager";
import { afterCommit, Transactional } from "@/common/decorators/transactional.decorator";
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, In, IsNull, Not } from "typeorm";
import { Team, TeamStatus } from "@/database/entities/team.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Cohort } from "@/database/entities/cohort.entity";
import {
  Participant,
  ParticipantPreference,
} from "@/database/entities/participant.entity";
import {
  MatchingConfigDto,
  RunMatchingDto,
  FinalizeMatchingDto,
  MatchingPreviewDto,
  MatchResultDto,
  MatchingStatsDto,
  BriefCapacityDto,
  TeamMatchStatusDto,
} from "./dto/matching.dto";

interface TeamWithPreferences {
  team: Team;
  rejectedBriefIds?: string[];
  briefRankings: string[];
  verticalPreferences: string[];
  sectorPreferences: string[];
  preferenceRows?: ParticipantPreference[];
  skills: string[];
  interests: string[];
}

interface BriefWithCapacity {
  brief: Brief;
  currentTeams: number;
  availableSlots: number;
  verticalCurrentTeams?: number;
}

interface MatchCandidate {
  teamId: string;
  briefId: string;
  score: number;
  scoreBreakdown: {
    rankingScore: number;
    verticalScore: number;
    skillScore: number;
    interestScore: number;
  };
  rankPosition: number | null;
  verticalMatch: boolean;
  skillOverlap: number;
  interestOverlap: number;
}

const ASSIGNMENT_POLICY_VERSION = "partner-only-brief-assignment-v3";
interface StoredMatchingPreview extends MatchingPreviewDto { teamSignatures: Record<string, string>; briefSignatures: Record<string, string> }

@Injectable()
export class MatchingService {
  private readonly logger = new Logger(MatchingService.name);

  // Cache for preview results

  constructor(
    @Inject(CACHE_MANAGER) private readonly previewStore: Cache,
    @InjectRepository(Team)
    private readonly teamRepository: Repository<Team>,
    @InjectRepository(Brief)
    private readonly briefRepository: Repository<Brief>,
    @InjectRepository(Cohort)
    private readonly cohortRepository: Repository<Cohort>,
    @InjectRepository(ParticipantPreference)
    private readonly preferenceRepository: Repository<ParticipantPreference>
  ) {}

  /** Read-only plan for the separately audited legacy cross-team brief correction. */
  async planPartnerReplacements(cohortId: string, sourceTeams: Team[]) {
    const cohort = await this.cohortRepository.findOneByOrFail({ id: cohortId });
    const config = this.normalizeConfig({ balanceDistribution: true, allowUnrankedAssignments: true, minimumMatchScore: 1 });
    const virtual = sourceTeams.map(team => {
      const copy = Object.assign(new Team(), team);
      copy.briefId = null as any;
      copy.briefPreference = TeamBriefPreference.PARTNER;
      if (copy.status !== TeamStatus.DISQUALIFIED) copy.status = TeamStatus.FORMING;
      return copy;
    });
    const eligible = virtual.filter(team => !assignmentTeamIssue(team, cohort));
    const briefs = await this.getAvailableBriefs(cohortId);
    const prepared = await this.prepareTeamsWithPreferences(eligible, briefs);
    const capacities = await this.prepareBriefsWithCapacity(briefs);
    const result = this.executeMatching(prepared, capacities, config);
    const signatures = Object.fromEntries(prepared.map(data => [data.team.id, this.teamSignature(data.team, data.preferenceRows || [], data.rejectedBriefIds)]));
    return { ...result, config,
      teamSignatures: signatures,
      briefSignatures: Object.fromEntries(briefs.map(brief => [brief.id, this.briefSignature(brief)])),
      loads: capacities.map(item => ({ briefId: item.brief.id, currentTeams: item.currentTeams, availableSlots: item.availableSlots, verticalCurrentTeams: item.verticalCurrentTeams })),
      briefs: briefs.map(brief => ({ id: brief.id, title: brief.title, country: briefCountry(brief) })),
      excluded: virtual.filter(team => assignmentTeamIssue(team, cohort)).map(team => ({ teamId: team.id, reason: assignmentTeamIssue(team, cohort)! })),
    };
  }

  /** Maintenance-only entry point. All safety checks and normal assignment hooks still apply. */
  async applyPlannedPartnerReplacement(teamId: string, briefId: string, cohortId: string) {
    if (!this.teamRepository.manager.queryRunner?.isTransactionActive) throw new Error("A replacement correction requires a database transaction");
    await this.assignBriefToTeam(teamId, briefId, cohortId);
  }

  /**
   * Run the matching algorithm and generate a preview
   */
  @Transactional("matching")
  async runMatching(
    cohortId: string,
    dto: RunMatchingDto = {}
  ): Promise<MatchingPreviewDto> {
    const cohort = await this.cohortRepository.findOne({
      where: { id: cohortId },
    });
    if (!cohort) {
      throw new NotFoundException("Cohort not found");
    }

    if (cohort.status !== "active") throw new BadRequestException("Brief assignment requires an active cohort");
    const config = this.normalizeConfig(dto.config);
    const warnings: string[] = [];

    // Get eligible teams (forming or active, without a brief)
    const allTeams = await this.getEligibleTeams(cohortId, dto.teamIds);
    
    const teams = allTeams.filter(team => !assignmentTeamIssue(team, cohort));
    const excludedTeams = allTeams.filter(team => assignmentTeamIssue(team, cohort));
    for (const team of excludedTeams) warnings.push(`${team.name}: ${assignmentTeamIssue(team, cohort)}`);

    if (teams.length === 0) {
      warnings.push("No eligible teams found for matching");
    }

    // Get available briefs
    const briefs = await this.getAvailableBriefs(cohortId, dto.briefIds);
    if (briefs.length === 0) {
      warnings.push("No available briefs found for matching");
    }

    // Prepare team data with preferences
    const prepared = await this.prepareTeamsWithPreferences(teams, briefs);
    const teamsWithPrefs = prepared.filter(data => config.teamSelection === "all" || (config.teamSelection === "ranked" ? data.briefRankings.length > 0 : data.briefRankings.length === 0));
    if (prepared.length !== teamsWithPrefs.length) warnings.push(`${prepared.length - teamsWithPrefs.length} eligible team(s) skipped by the selected ranking scope`);

    // Prepare brief data with capacity
    const briefsWithCapacity = await this.prepareBriefsWithCapacity(
      briefs,
      config.maxTeamsPerBrief
    );

    // Run the matching algorithm
    const { matches, unmatchedTeamIds } = this.executeMatching(
      teamsWithPrefs,
      briefsWithCapacity,
      config
    );

    // Add undersized team IDs to unmatched (they were excluded)
    const allUnmatchedTeamIds = [
      ...unmatchedTeamIds,
      ...excludedTeams.map((t) => t.id),
    ];

    // Calculate statistics
    const statistics = this.calculateStatistics(
      teamsWithPrefs.length + excludedTeams.length,
      briefs.length,
      matches,
      allUnmatchedTeamIds,
      briefsWithCapacity
    );

    // Build match results with full details
    const matchResults = await this.buildMatchResults(matches, teams, briefs);
    const noFit = matches.filter(match => match.score === 0).length;
    if (noFit) warnings.push(`${noFit} assignment(s) have no recorded ranking, sector, skill or interest alignment. Review or exclude these matches before finalizing.`);

    const preview: MatchingPreviewDto = {
      previewId: randomUUID(),
      policyVersion: ASSIGNMENT_POLICY_VERSION,
      cohortId,
      cohortName: cohort.name,
      generatedAt: new Date(),
      statistics,
      matches: matchResults,
      unmatchedTeamIds: allUnmatchedTeamIds,
      unmatchedReasons: [
        ...excludedTeams.map(team => ({ teamId: team.id, teamName: team.name, reason: assignmentTeamIssue(team, cohort)! })),
        ...teamsWithPrefs.filter(data => unmatchedTeamIds.includes(data.team.id)).map(data => {
          const countries = confirmedTeamCountries(data.team.members, cohortId);
          const countryBriefs = briefsWithCapacity.filter(item => isBriefCountryAllowed(item.brief, countries));
          const notRejected = countryBriefs.filter(item => !data.rejectedBriefIds?.includes(item.brief.id));
          const available = notRejected.filter(item => item.availableSlots > 0);
          const ranked = available.filter(item => config.allowUnrankedAssignments || data.briefRankings.includes(item.brief.id));
          const sector = ranked.filter(item => !config.requireSectorMatch || this.calculateMatchScore(data, item.brief, config).verticalMatch);
          const reason = !countryBriefs.length ? "No approved brief matches a confirmed member's country"
            : !notRejected.length ? "The team has rejected all available briefs in its countries; review alternatives or choose the own-brief route"
            : !available.length ? "All briefs in the team's countries are at capacity"
            : !ranked.length ? "No available brief is ranked by the team; unranked alternatives are disabled"
            : !sector.length ? "No available brief matches the required sector alignment"
            : !sector.some(item => this.calculateMatchScore(data, item.brief, config).score >= config.minimumMatchScore) ? `No available brief reaches the minimum fit score of ${config.minimumMatchScore}`
            : "Suitable brief capacity was allocated to other teams; increase capacity or review assignment settings";
          return { teamId: data.team.id, teamName: data.team.name, reason };
        }),
      ],
      configUsed: config,
      warnings,
    };

    const stored: StoredMatchingPreview = { ...preview,
      teamSignatures: Object.fromEntries(teamsWithPrefs.map(data => [data.team.id, this.teamSignature(data.team, data.preferenceRows || [], data.rejectedBriefIds)])),
      briefSignatures: Object.fromEntries(briefs.map(brief => [brief.id, this.briefSignature(brief)])),
    };
    await this.previewStore.set("matching:" + cohortId, stored, 30 * 60 * 1000);

    return preview;
  }

  /**
   * Get the current matching preview
   */
  async getMatchingPreview(cohortId: string): Promise<MatchingPreviewDto | null> {
    const stored = await this.previewStore.get<StoredMatchingPreview>("matching:" + cohortId);
    if (!stored || stored.policyVersion !== ASSIGNMENT_POLICY_VERSION || !stored.previewId || !stored.teamSignatures || !stored.briefSignatures) return null;
    if (await this.previewStore.get("matching:finalized:" + stored.previewId)) return null;
    const { teamSignatures: _teams, briefSignatures: _briefs, ...preview } = stored;
    return preview;
  }

  /**
   * Clear the matching preview cache
   */
  @Transactional("matching")
  async clearPreviewCache(cohortId: string): Promise<void> {
    await this.previewStore.del("matching:" + cohortId);
  }

  /**
   * Finalize matching and apply assignments
   */
  @Transactional("matching")
  async finalizeMatching(
    cohortId: string,
    dto: FinalizeMatchingDto
  ): Promise<{ assignedCount: number; errors: string[] }> {
    const preview = await this.previewStore.get<StoredMatchingPreview>("matching:" + cohortId);
    if (!preview || preview.policyVersion !== ASSIGNMENT_POLICY_VERSION || !preview.teamSignatures || !preview.briefSignatures) {
      throw new BadRequestException(
        "No matching preview found. Run matching first."
      );
    }

    if (!dto?.previewId || dto.previewId !== preview.previewId) throw new BadRequestException("This preview has changed. Reload and review the latest preview before finalizing.");
    if (await this.previewStore.get("matching:finalized:" + preview.previewId)) throw new BadRequestException("This preview has already been finalized. Run a fresh preview.");
    if (new Set((dto.overrides || []).map(item => item.teamId)).size !== (dto.overrides || []).length) throw new BadRequestException("Choose only one override per team");
    const errors: string[] = [];
    let assignedCount = 0;

    // Build final assignments map
    const assignments = new Map<string, string>();

    // Start with preview matches
    for (const match of preview.matches) {
      if (!dto.excludeTeamIds?.includes(match.teamId)) {
        assignments.set(match.teamId, match.briefId);
      }
    }

    // Apply overrides
    if (dto.overrides) {
      for (const override of dto.overrides) {
        if (!dto.excludeTeamIds?.includes(override.teamId)) assignments.set(override.teamId, override.briefId);
      }
    }

    // Apply assignments
    // Acquire all team locks before any brief lock; a concurrent manual assignment
    // must not deadlock by holding a later team while waiting for an earlier brief.
    if (this.teamRepository.manager) {
      for (const teamId of [...assignments.keys()].filter(id => preview.teamSignatures[id]).sort()) await this.teamRepository.findOne({ where: { id: teamId }, lock: { mode: "pessimistic_write" } });
      for (const briefId of [...new Set(assignments.values())].filter(id => preview.briefSignatures[id]).sort()) await this.briefRepository.findOne({ where: { id: briefId }, lock: { mode: "pessimistic_write" } });
    }
    for (const [teamId, briefId] of assignments) {
      try {
        if (!preview.teamSignatures[teamId]) throw new BadRequestException("Team was not eligible in this preview; run a fresh preview");
        if (!preview.briefSignatures[briefId]) throw new BadRequestException("Brief was not included in this preview; run a fresh preview");
        await this.assignBriefToTeam(teamId, briefId, cohortId, preview.teamSignatures[teamId], preview.configUsed.maxTeamsPerBrief, preview.briefSignatures[briefId]);
        assignedCount++;
      } catch (error) {
        const name = preview.matches.find(match => match.teamId === teamId)?.teamName || preview.unmatchedReasons?.find(item => item.teamId === teamId)?.teamName || teamId;
        errors.push(`Failed to assign ${name} (${teamId}) to brief ${briefId}: ${error.message}`);
      }
    }

    afterCommit(this, async () => {
      // An immutable completion marker cannot delete a newer preview generated
      // immediately after the DB transaction releases its cohort lock.
      await this.previewStore.set("matching:finalized:" + preview.previewId, true, 30 * 60 * 1000);
    });

    return { assignedCount, errors };
  }

  /**
   * Get brief capacity summary for a cohort
   */
  async getBriefCapacities(cohortId: string): Promise<BriefCapacityDto[]> {
    const briefs = await this.briefRepository.find({
      where: { cohortId, status: BriefStatus.APPROVED },
      relations: ["organization", "vertical"],
    });

    const preview = await this.getMatchingPreview(cohortId);
    const previewAssignments = new Map<string, number>();

    if (preview) {
      for (const match of preview.matches) {
        const count = previewAssignments.get(match.briefId) || 0;
        previewAssignments.set(match.briefId, count + 1);
      }
    }

    return Promise.all(
      briefs.filter(isPoolBrief).map(async (brief) => {
        const currentTeams = await this.teamRepository.count({
          where: { briefId: brief.id, status: Not(TeamStatus.DISQUALIFIED) },
        });

        return {
          briefId: brief.id,
          briefTitle: brief.title,
          organizationName: brief.organization?.name || "Unknown",
          verticalName: brief.vertical?.name || null,
          maxTeams: brief.maxTeams,
          currentTeams,
          previewTeams: previewAssignments.get(brief.id) || 0,
          availableSlots: Math.max(0, brief.maxTeams - currentTeams),
        };
      })
    );
  }

  /**
   * Get team matching status for a cohort
   */
  async getTeamMatchStatus(cohortId: string): Promise<TeamMatchStatusDto[]> {
    const teams = await this.teamRepository.find({
      where: {
        cohortId,
        status: In([TeamStatus.FORMING, TeamStatus.ACTIVE]),
      },
      relations: ["cohort", "members", "members.participant"],
    });

    const preview = await this.getMatchingPreview(cohortId);
    const previewAssignments = new Map<string, { briefId: string; score: number }>();

    if (preview) {
      for (const match of preview.matches) {
        previewAssignments.set(match.teamId, {
          briefId: match.briefId,
          score: match.score,
        });
      }
    }

    return Promise.all(
      teams.map(async (team) => {
        const preferences = await this.getTeamAggregatedPreferences(team);
        const previewMatch = previewAssignments.get(team.id);

        return {
          teamId: team.id,
          teamName: team.name,
          eligibleForAssignment: !assignmentTeamIssue(team, team.cohort),
          exclusionReason: assignmentTeamIssue(team, team.cohort) || undefined,
          memberCount: team.members.filter(member => member.status === "confirmed" && member.participant).length,
          briefPreference: team.briefPreference || TeamBriefPreference.PARTNER,
          hasPreferences: preferences.briefRankings.length > 0,
          rankedBriefIds: preferences.briefRankings,
          currentBriefId: team.briefId || null,
          previewBriefId: previewMatch?.briefId || null,
          previewScore: previewMatch?.score || null,
        };
      })
    );
  }

  // ============ Private Methods ============

  private normalizeConfig(config?: MatchingConfigDto): Omit<Required<MatchingConfigDto>, 'maxTeamsPerBrief'> & { maxTeamsPerBrief?: number } {
    return {
      firstChoiceWeight: config?.firstChoiceWeight ?? 1.0,
      secondChoiceWeight: config?.secondChoiceWeight ?? 0.8,
      thirdChoiceWeight: config?.thirdChoiceWeight ?? 0.6,
      fourthChoiceWeight: config?.fourthChoiceWeight ?? 0.4,
      fifthChoiceWeight: config?.fifthChoiceWeight ?? 0.2,
      verticalWeight: config?.verticalWeight ?? 0.5,
      skillOverlapWeight: config?.skillOverlapWeight ?? 0.3,
      balanceDistribution: config?.balanceDistribution ?? true,
      interestOverlapWeight: config?.interestOverlapWeight ?? 0.15,
      allowUnrankedAssignments: config?.allowUnrankedAssignments ?? true,
      requireSectorMatch: config?.requireSectorMatch ?? false,
      minimumMatchScore: config?.minimumMatchScore ?? 0,
      teamSelection: config?.teamSelection ?? "all",
      maxTeamsPerBrief: config?.maxTeamsPerBrief,
    };
  }

  private async getEligibleTeams(
    cohortId: string,
    teamIds?: string[]
  ): Promise<Team[]> {
    const where: any = {
      cohortId,
      status: In([TeamStatus.FORMING, TeamStatus.ACTIVE]),
      briefId: IsNull(),
      briefPreference: TeamBriefPreference.PARTNER,
    };

    if (teamIds?.length) {
      where.id = In(teamIds);
    }

    const teams = await this.teamRepository.find({
      where,
      relations: ["cohort", "members", "members.participant"],
    });
    return teams.filter(team => !team.briefId && team.briefPreference !== TeamBriefPreference.OWN);
  }

  private async getAvailableBriefs(
    cohortId: string,
    briefIds?: string[]
  ): Promise<Brief[]> {
    const where: any = {
      cohortId,
      status: BriefStatus.APPROVED,
    };

    if (briefIds?.length) {
      where.id = In(briefIds);
    }

    return (await this.briefRepository.find({
      where,
      relations: ["organization", "vertical"],
      order: { id: "ASC" },
    })).filter(isPoolBrief);
  }

  private async prepareTeamsWithPreferences(teams: Team[], briefs: Brief[]): Promise<TeamWithPreferences[]> {
    const rejections = await rejectedBriefsForTeams(this.teamRepository.manager, teams.map(team => team.id));
    const ids = teams.flatMap(team => team.members.filter(member => member.status === "confirmed" && member.participant).map(member => member.participantId));
    const rows = ids.length ? await this.preferenceRepository.find({ where: { participantId: In(ids) } }) : [];
    return Promise.all(teams.map(async team => {
      const members = new Set(team.members.filter(member => member.status === "confirmed").map(member => member.participantId));
      const preferenceRows = rows.filter(row => members.has(row.participantId));
      const countries = confirmedTeamCountries(team.members, team.cohortId);
      const rejectedBriefIds = rejections.get(team.id) || [];
      const allowed = new Set(briefs.filter(brief => !rejectedBriefIds.includes(brief.id) && isBriefCountryAllowed(brief, countries)).map(brief => brief.id));
      return { team, preferenceRows, rejectedBriefIds, ...await this.getTeamAggregatedPreferences(team, preferenceRows, allowed) };
    }));
  }

  private async getTeamAggregatedPreferences(team: Team, suppliedPreferences?: ParticipantPreference[], allowedBriefIds?: Set<string>): Promise<{
    briefRankings: string[];
    verticalPreferences: string[];
    sectorPreferences: string[];
    skills: string[];
    interests: string[];
  }> {
    const participantIds = team.members.filter(member => member.status === "confirmed" && member.participant).map((m) => m.participantId);

    const preferences = suppliedPreferences || (participantIds.length ? await this.preferenceRepository.find({ where: { participantId: In(participantIds) } }) : []);

    // Aggregate brief rankings using Borda count
    const briefScores = new Map<string, number>();
    for (const pref of preferences) {
      if (pref.briefRankings) {
        [...new Set(pref.briefRankings)].slice(0, 5).forEach((briefId, index) => {
          if (allowedBriefIds && !allowedBriefIds.has(briefId)) return;
          const score = 5 - index; // 5 for first, 4 for second, etc.
          briefScores.set(briefId, (briefScores.get(briefId) || 0) + score);
        });
      }
    }

    // Sort by aggregated score
    const briefRankings = Array.from(briefScores.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([briefId]) => briefId)
      .slice(0, 5);

    // Aggregate vertical preferences
    const verticalCounts = new Map<string, number>();
    for (const pref of preferences) {
      if (pref.verticalId1) {
        verticalCounts.set(
          pref.verticalId1,
          (verticalCounts.get(pref.verticalId1) || 0) + 2
        );
      }
      if (pref.verticalId2) {
        verticalCounts.set(
          pref.verticalId2,
          (verticalCounts.get(pref.verticalId2) || 0) + 1
        );
      }
    }

    const verticalPreferences = Array.from(verticalCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([verticalId]) => verticalId);

    const sectorCounts = new Map<string, number>();
    for (const preference of preferences) {
      if (preference.firstChoiceSector) sectorCounts.set(preference.firstChoiceSector, (sectorCounts.get(preference.firstChoiceSector) || 0) + 2);
      if (preference.backupSector) sectorCounts.set(preference.backupSector, (sectorCounts.get(preference.backupSector) || 0) + 1);
    }
    const sectorPreferences = [...sectorCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([sector]) => sector);

    // Aggregate skills
    const skills = new Set<string>();
    for (const member of team.members.filter(member => member.status === "confirmed" && member.participant)) {
      if (member.participant.skills) {
        member.participant.skills.forEach((skill) => skills.add(skill));
      }
    }

    // Aggregate interests
    const interests = new Set<string>();
    for (const member of team.members.filter(member => member.status === "confirmed" && member.participant)) {
      if (member.participant.interests) {
        member.participant.interests.forEach((interest) => interests.add(interest));
      }
    }

    return {
      briefRankings,
      verticalPreferences,
      sectorPreferences,
      skills: Array.from(skills),
      interests: Array.from(interests),
    };
  }

  private async prepareBriefsWithCapacity(
    briefs: Brief[],
    maxTeamsOverride?: number
  ): Promise<BriefWithCapacity[]> {
    const cohortIds = [...new Set(briefs.map(b => b.cohortId))];
    const loads: Array<{ verticalId: string; count: string }> = cohortIds.length ? await this.teamRepository.manager.query(`
      SELECT b.vertical_id AS "verticalId",count(*)::text AS count FROM teams t
      JOIN briefs b ON b.id=t.brief_id AND b.deleted_at IS NULL AND b.source='partner' AND b.submitted_by_team_id IS NULL
      WHERE t.deleted_at IS NULL AND t.status<>'disqualified' AND t.cohort_id=ANY($1::uuid[])
      GROUP BY b.vertical_id`, [cohortIds]) : [];
    const verticalLoads = new Map(loads.map(row => [row.verticalId, Number(row.count)]));
    return Promise.all(
      briefs.filter(isPoolBrief).map(async (brief) => {
        const currentTeams = await this.teamRepository.count({
          where: { briefId: brief.id, status: Not(TeamStatus.DISQUALIFIED) },
        });

        const maxTeams = effectiveBriefCapacity(brief.maxTeams, maxTeamsOverride);
        const availableSlots = Math.max(0, maxTeams - currentTeams);

        return {
          brief,
          currentTeams,
          availableSlots,
          verticalCurrentTeams: brief.verticalId ? verticalLoads.get(brief.verticalId) || 0 : 0,
        };
      })
    );
  }

  /**
   * Maximize assigned teams, then preference score, then optional distribution balance
   */
  private executeMatching(
    teams: TeamWithPreferences[],
    briefs: BriefWithCapacity[],
    config: Omit<Required<MatchingConfigDto>, 'maxTeamsPerBrief'> & { maxTeamsPerBrief?: number }
  ): { matches: MatchCandidate[]; unmatchedTeamIds: string[] } {
    const matches: MatchCandidate[] = [];
    const unmatchedTeamIds: string[] = [];

    // Calculate all possible match scores
    const allCandidates: MatchCandidate[] = [];
    for (const teamData of teams) {
      for (const briefData of briefs) {
        if (briefData.availableSlots > 0) {
          if (teamData.rejectedBriefIds?.includes(briefData.brief.id)) continue;
          if (!isBriefCountryAllowed(briefData.brief, confirmedTeamCountries(teamData.team.members, teamData.team.cohortId))) continue;
          const candidate = this.calculateMatchScore(
            teamData,
            briefData.brief,
            config
          );
          if (!config.allowUnrankedAssignments && candidate.rankPosition === null) continue;
          if (config.requireSectorMatch && !candidate.verticalMatch) continue;
          if (candidate.score < config.minimumMatchScore) continue;
          allCandidates.push(candidate);
        }
      }
    }

    matches.push(...solveBriefAssignment(allCandidates, briefs.map(item => ({ briefId: item.brief.id, availableSlots: item.availableSlots,
      currentTeams: item.currentTeams || 0, verticalId: item.brief.verticalId, verticalCurrentTeams: item.verticalCurrentTeams })), config.balanceDistribution));
    const assignedTeams = new Set(matches.map(match => match.teamId));
    for (const teamData of teams) if (!assignedTeams.has(teamData.team.id)) unmatchedTeamIds.push(teamData.team.id);

    return { matches, unmatchedTeamIds };
  }

  private calculateMatchScore(
    teamData: TeamWithPreferences,
    brief: Brief,
    config: Omit<Required<MatchingConfigDto>, 'maxTeamsPerBrief'> & { maxTeamsPerBrief?: number }
  ): MatchCandidate {
    const rankWeights = [
      config.firstChoiceWeight,
      config.secondChoiceWeight,
      config.thirdChoiceWeight,
      config.fourthChoiceWeight,
      config.fifthChoiceWeight,
    ];

    // Calculate ranking score (max 40 points)
    const rankPosition = teamData.briefRankings.indexOf(brief.id);
    let rankingScore = 0;
    if (rankPosition >= 0 && rankPosition < 5) {
      rankingScore = rankWeights[rankPosition] * 40;
    }

    // Calculate vertical match score (max 25 points)
    let verticalScore = 0;
    const sector = matchingSectorForVertical(brief.vertical?.name);
    const sectorRank = sector ? (teamData.sectorPreferences || []).indexOf(sector) : -1;
    const legacyRank = brief.verticalId ? teamData.verticalPreferences.indexOf(brief.verticalId) : -1;
    const verticalRank = sectorRank >= 0 ? sectorRank : legacyRank;
    const verticalMatch = verticalRank >= 0;
    if (verticalMatch) verticalScore = config.verticalWeight * (verticalRank === 0 ? 25 : 15);

    // Calculate skill overlap score (max 20 points)
    let skillScore = 0;
    let skillOverlap = 0;
    if (brief.tags?.length && teamData.skills.length) {
      const briefTags = new Set(brief.tags.map((t) => t.toLowerCase()));
      skillOverlap = teamData.skills.filter((s) =>
        briefTags.has(s.toLowerCase())
      ).length;
      skillScore =
        config.skillOverlapWeight * Math.min(skillOverlap * 8, 20);
    }

    // Calculate interest overlap score (max 15 points)
    let interestScore = 0;
    let interestOverlap = 0;
    if (teamData.interests.length) {
      const normalize = (value: string) => matchingSectorForVertical(value) || value.trim().toLowerCase();
      const briefTags = new Set([...(brief.tags || []), ...(brief.vertical?.name ? [brief.vertical.name] : [])].map(normalize));
      interestOverlap = teamData.interests.filter((i) =>
        briefTags.has(normalize(i))
      ).length;
      interestScore = config.interestOverlapWeight * Math.min(interestOverlap * 6, 15);
    }

    const maximum = Math.max(...rankWeights) * 40 + config.verticalWeight * 25 + config.skillOverlapWeight * 20 + config.interestOverlapWeight * 15;
    const parts = [rankingScore, verticalScore, skillScore, interestScore].map(value => maximum ? value / maximum * 100 : 0);
    const totalScore = Math.round(parts.reduce((sum, value) => sum + value, 0));
    const normalized = parts.map(Math.floor);
    const remaining = totalScore - normalized.reduce((sum, value) => sum + value, 0);
    parts.map((value, index) => ({ index, fraction: value - normalized[index] })).sort((a, b) => b.fraction - a.fraction || a.index - b.index).slice(0, remaining).forEach(item => normalized[item.index]++);

    return {
      teamId: teamData.team.id,
      briefId: brief.id,
      score: totalScore,
      scoreBreakdown: {
        rankingScore: normalized[0],
        verticalScore: normalized[1],
        skillScore: normalized[2],
        interestScore: normalized[3],
      },
      rankPosition: rankPosition >= 0 ? rankPosition + 1 : null,
      verticalMatch: !!verticalMatch,
      skillOverlap,
      interestOverlap,
    };
  }

  private calculateStatistics(
    totalTeams: number,
    totalBriefs: number,
    matches: MatchCandidate[],
    unmatchedTeamIds: string[],
    capacities: BriefWithCapacity[] = []
  ): MatchingStatsDto {
    const matchedTeams = matches.length;
    const unmatchedTeams = unmatchedTeamIds.length;

    const averageScore =
      matches.length > 0
        ? matches.reduce((sum, m) => sum + m.score, 0) / matches.length
        : 0;

    const firstChoiceCount = matches.filter((m) => m.rankPosition === 1).length;
    const topThreeCount = matches.filter(
      (m) => m.rankPosition && m.rankPosition <= 3
    ).length;
    const rankedCount = matches.filter((m) => m.rankPosition !== null).length;
    const unrankedCount = matches.filter((m) => m.rankPosition === null).length;

    const briefsWithTeams = new Set(matches.map((m) => m.briefId)).size;

    return {
      totalTeams,
      matchedTeams,
      unmatchedTeams,
      totalBriefs,
      briefsWithTeams,
      briefsAtCapacity: capacities.filter(item => matches.filter(match => match.briefId === item.brief.id).length >= item.availableSlots).length,
      averageScore: Math.round(averageScore * 10) / 10,
      firstChoicePercentage:
        matchedTeams > 0 ? Math.round((firstChoiceCount / matchedTeams) * 100) : 0,
      topThreePercentage:
        matchedTeams > 0 ? Math.round((topThreeCount / matchedTeams) * 100) : 0,
      matchedToRankedBrief: rankedCount,
      matchedToUnrankedBrief: unrankedCount,
    };
  }

  private async buildMatchResults(
    matches: MatchCandidate[],
    teams: Team[],
    briefs: Brief[]
  ): Promise<MatchResultDto[]> {
    const teamMap = new Map(teams.map((t) => [t.id, t]));
    const briefMap = new Map(briefs.map((b) => [b.id, b]));

    return matches.map((match) => {
      const team = teamMap.get(match.teamId)!;
      const brief = briefMap.get(match.briefId)!;

      return {
        teamId: match.teamId,
        teamName: team.name,
        briefId: match.briefId,
        briefTitle: brief.title,
        organizationName: brief.organization?.name || "Unknown",
        score: match.score,
        scoreBreakdown: match.scoreBreakdown,
        rankPosition: match.rankPosition,
        verticalMatch: match.verticalMatch,
        skillOverlap: match.skillOverlap,
        interestOverlap: match.interestOverlap,
      };
    });
  }

  private teamSignature(team: Team, preferences: ParticipantPreference[], rejectedBriefIds: string[] = []): string {
    const members = team.members.filter(member => member.status === "confirmed").map(member => ({
      id: member.participantId, country: member.participant?.country, cohortId: member.participant?.cohortId,
      status: member.participant?.status, optedOut: !!member.participant?.programmeOptedOut,
      skills: [...(member.participant?.skills || [])].sort(), interests: [...(member.participant?.interests || [])].sort(),
    })).sort((a, b) => a.id.localeCompare(b.id));
    const answers = preferences.map(preference => ({ id: preference.participantId, rankings: preference.briefRankings || [],
      first: preference.firstChoiceSector, backup: preference.backupSector,
      vertical1: preference.verticalId1, vertical2: preference.verticalId2,
    })).sort((a, b) => a.id.localeCompare(b.id));
    return createHash("sha256").update(JSON.stringify({ cohort: team.cohortId, status: team.status, preference: team.briefPreference, brief: team.briefId || null, members, answers, rejectedBriefIds: [...rejectedBriefIds].sort() })).digest("hex");
  }

  private briefSignature(brief: Brief): string {
    return createHash("sha256").update(JSON.stringify({ id: brief.id, cohort: brief.cohortId, status: brief.status,
      country: briefCountry(brief), vertical: brief.verticalId, tags: [...(brief.tags || [])].sort(),
      source: brief.source || "partner", shared: !!brief.shareWithTeams, maximum: brief.maxTeams,
      title: brief.title, description: brief.description, problem: brief.problemStatement,
    })).digest("hex");
  }

  @Transactional()
  private async assignBriefToTeam(
    teamId: string,
    briefId: string,
    cohortId?: string,
    expectedSignature?: string,
    capacityCeiling?: number,
    expectedBriefSignature?: string,
  ): Promise<void> {
    await this.teamRepository.findOne({ where: { id: teamId }, lock: { mode: "pessimistic_write" } });
    const team = await this.teamRepository.findOne({
      where: { id: teamId },
      relations: ["cohort", "members", "members.participant"],
    });

    if (!team) {
      throw new NotFoundException(`Team ${teamId} not found`);
    }

    await assertBriefNotRejected(this.teamRepository.manager, teamId, briefId);

    const cohort = team.cohort || await this.cohortRepository.findOne({ where: { id: team.cohortId } });
    if (!cohort || cohort.status !== "active") throw new BadRequestException("Brief assignment requires an active cohort");
    const issue = assignmentTeamIssue(team, cohort);
    if (issue) throw new BadRequestException(issue);
    if (expectedSignature) {
      const rows = await this.preferenceRepository.find({ where: { participantId: In(team.members.filter(member => member.status === "confirmed").map(member => member.participantId)) } });
      const rejected = (await rejectedBriefsForTeams(this.teamRepository.manager, [teamId])).get(teamId) || [];
      if (this.teamSignature(team, rows, rejected) !== expectedSignature) throw new BadRequestException("Team membership, matching answers or rejected briefs changed after preview; run a fresh preview");
    }
    if (cohortId && team.cohortId !== cohortId) throw new BadRequestException("Team does not belong to the selected cohort");
    if (![TeamStatus.FORMING, TeamStatus.ACTIVE].includes(team.status)) throw new BadRequestException("Team is no longer eligible for brief assignment");
    if (team.briefPreference === TeamBriefPreference.OWN) throw new BadRequestException("This team plans to create its own brief and is excluded from partner brief assignment");

    if (team.briefId) {
      throw new BadRequestException(`Team ${teamId} already has a brief assigned`);
    }

    await this.briefRepository.findOne({ where: { id: briefId }, lock: { mode: "pessimistic_write" } });
    const brief = await this.briefRepository.findOne({
      where: { id: briefId, cohortId: team.cohortId, status: BriefStatus.APPROVED },
      relations: ["organization"],
    });

    if (!brief || !isPoolBrief(brief)) {
      throw new NotFoundException(`Brief ${briefId} not found`);
    }
    if (expectedBriefSignature && this.briefSignature(brief) !== expectedBriefSignature) throw new BadRequestException("Brief details changed after preview; run a fresh preview");

    // Check capacity
    const currentCount = await this.teamRepository.count({
      where: { briefId, status: Not(TeamStatus.DISQUALIFIED) },
    });

    if (currentCount >= effectiveBriefCapacity(brief.maxTeams, capacityCeiling)) {
      throw new BadRequestException(
        `Brief ${briefId} has reached maximum team capacity`
      );
    }

    if (!isBriefCountryAllowed(brief, confirmedTeamCountries(team.members, team.cohortId))) throw new BadRequestException("The brief's problem country must match a confirmed team member's country");

    // Assign brief and update status
    team.briefId = briefId;
    team.problemChosenAt = new Date();
    team.competitionCountry = briefCountry(brief);
    team.status = TeamStatus.FORMING;
    // A brief from a resident member's country preserves an existing timely registration.
    team.challengeStartedAt = null;

    await this.teamRepository.save(team);

    // Update brief teams count
    await this.briefRepository.update(briefId, { teamsCount: currentCount + 1 });
    await finishBriefCorrectionAssignment(this.teamRepository.manager, teamId);
    await enqueueBriefAssignmentNotices(this.teamRepository.manager, [teamId]);
  }
}
