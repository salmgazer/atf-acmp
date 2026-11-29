import type { BuilderStatus } from './formation-policy';

export const FORMATION_REPORT_REASONS = {
  pending_approval: { label: 'Awaiting team approval', description: 'A pending membership reserves this participant from automatic matching.', action: 'Contact the team lead to review and accept or decline the request.' },
  membership_review: { label: 'Membership needs staff review', description: 'An inconsistent or ineligible membership needs attention.', action: 'Review the participant and team records before changing membership.' },
  opted_out: { label: 'Opted out', description: 'The participant has opted out of the programme.', action: 'Keep excluded unless staff verify and record a return to the programme.' },
  inactive: { label: 'Inactive account', description: 'The participant account is inactive.', action: 'Review the account with staff before reactivating it.' },
  onboarding_incomplete: { label: 'Onboarding incomplete', description: 'The participant has not completed onboarding.', action: 'Ask the participant to sign in and finish onboarding.' },
  matching_incomplete: { label: 'Matching questions incomplete', description: 'The matching profile has not been completed.', action: 'Ask the participant to complete the matching questions.' },
  learning_incomplete: { label: 'Learning admission requirement', description: 'The halfway learning requirement is not recorded as complete.', action: 'Verify learning progress and update the learning record when supported.' },
  profile_incomplete: { label: 'Profile needs correction', description: 'Required participant details need attention.', action: 'Review the eligibility issues on the participant record.' },
  full_team: { label: 'Declared a full team', description: 'The participant selected Full team but has no membership.', action: 'Ask them to assemble their existing team, or change their preference to Need a team or Part of a team.' },
  status_review: { label: 'Participant status needs review', description: 'The participant meets individual checks but is not marked Ready for formation.', action: 'Staff should review the participant status and membership history.' },
  proposed_team: { label: 'Proposed in a new team', description: 'The current preview proposes a new team for this participant.', action: 'Review and finalise the preview to create the proposed team.' },
  proposed_backfill: { label: 'Proposed for an existing team', description: 'The current preview proposes adding this participant to an existing team.', action: 'Review and finalise the preview; the team lead must then review the pending addition.' },
  matching_constraints: { label: 'Not placed by the preview', description: 'Individual checks pass, but the preview did not place this participant.', action: 'Review available places, builder/non-computing coverage, country consent and formation settings. A specific shortage is not established by this category alone.' },
  ready_to_match: { label: 'Ready for a fresh preview', description: 'No current usable preview placement is available for this eligible participant.', action: 'Run and review a fresh formation preview when team formation is open.' },
} as const;
export type FormationReportReason = keyof typeof FORMATION_REPORT_REASONS;
export type FormationReportScope = 'ready' | 'all';
export interface FormationContact {
  id: string; participantId: string; name: string; email: string; phone: string | null; whatsapp: string | null;
}
export interface FormationReportRow {
  participant: FormationContact & { country: string; group: string | null; institution: string | null; status: string; onboardingComplete: boolean };
  reason: FormationReportReason; issues: string[]; pendingSince: string | null; waitingDays: number | null;
  team: { id: string | null; name: string; confirmedMembers: number; pendingMembers: number; lead: FormationContact | null; coLead: FormationContact | null; proposed: boolean } | null;
  matching: { preferredRole: string | null; firstChoiceSector: string | null; backupSector: string | null; teamStatus: string | null; crossCountryWilling: boolean | null; availabilityNotes: string | null; completedAt: string | null };
  builder: { status: BuilderStatus; counted: boolean; language: string | null; proficiency: string | null; development: boolean | null; testing: boolean | null; deployment: boolean | null; confirmed: boolean };
  learning: { halfway: boolean | null; finished: boolean | null; certificate: boolean | null; nonComputing: boolean };
}
export interface FormationReportFilters {
  scope?: FormationReportScope; reason?: FormationReportReason; country?: string; group?: string; search?: string; previewUnassigned?: boolean; minWaitingDays?: number; page?: number; limit?: number;
}
export interface FormationReport {
  cohortId: string; cohortName: string; generatedAt: string; formationOpen: boolean;
  preview: { generatedAt: string; usable: boolean; unassignedCount: number; message: string } | null;
  summary: { totalParticipants: number; confirmedParticipants: number; withoutConfirmedTeam: number; readyParticipants: number; readyAwaitingApproval: number; readyWithoutMembership: number; scopeTotal: number; awaitingApproval: number; withoutMembership: number; affectedTeams: number; pendingSevenDays: number; pendingFourteenDays: number; filteredTotal: number };
  reasons: { reason: FormationReportReason; count: number }[];
  countries: string[]; groups: string[];
  data: FormationReportRow[]; page: number; limit: number; totalPages: number;
}
