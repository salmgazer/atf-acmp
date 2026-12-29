/** Published standings contract shared by the API and all portal views. */
export interface LeaderboardEntry {
  rank: number | null;
  teamId: string;
  teamName: string;
  verticalId: string;
  verticalName: string;
  country: string | null;
  memberCount: number;
  finalScore: number | null;
  resultStatus: "ranked" | "awaiting_result";
  stageScores: Array<{
    stageId: string;
    stageName: string;
    score: number | null;
  }>;
  evaluatedAt: string | null;
}

export interface LeaderboardResponse {
  entries: LeaderboardEntry[];
  countries: string[];
  stages: Array<{ id: string; name: string; number: number }>;
  meta: {
    total: number;
    totalTeams: number;
    rankedTeams: number;
    rankingState: "stage" | "overall_pending";
    limit: number;
    offset: number;
    cohortId: string;
    cohortName: string;
    isPublic: boolean;
    showScores: boolean;
  };
  filters: {
    verticalId?: string;
    country?: string;
    stageId?: string;
    search?: string;
  };
}

