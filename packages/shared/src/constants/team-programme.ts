import { TEAM_WORKFLOW_STEPS, type TeamWorkflowStep } from './team-workflow';

export const TEAM_PROGRAMME_STAGES = [...TEAM_WORKFLOW_STEPS,
  { key: 'completed', number: null, name: 'Programme completed' },
  { key: 'disqualified', number: null, name: 'Disqualified' },
  { key: 'unconfigured', number: null, name: 'Programme not configured' },
] as const;
export type TeamProgrammeStage = TeamWorkflowStep | 'completed' | 'disqualified' | 'unconfigured';
export const TEAM_STAGE_STATES = {
  no_members: 'No confirmed members', pending_members: 'Awaiting member confirmation',
  awaiting_registration: 'Awaiting team registration', awaiting_assignment: 'Awaiting partner brief',
  own_draft: 'Own brief: draft', own_review: 'Own brief: awaiting review', own_changes: 'Own brief: changes requested', own_declined: 'Own brief: declined', own_approved: 'Own brief: approved, awaiting assignment',
  not_submitted: 'Not submitted', draft: 'Draft saved', awaiting_review: 'Awaiting review',
  approved: 'Approved / passed', changes_requested: 'Changes requested', assessment_incomplete: 'Assessment needs attention',
  completed: 'Completed', disqualified: 'Disqualified', unconfigured: 'Programme not configured',
} as const;
export type TeamStageState = keyof typeof TEAM_STAGE_STATES;
export const TEAM_STAGE_STATE_OPTIONS: Record<TeamProgrammeStage, readonly TeamStageState[]> = {
  team: ['no_members', 'pending_members'],
  problem: ['awaiting_registration', 'awaiting_assignment', 'own_draft', 'own_review', 'own_changes', 'own_declined', 'own_approved'],
  proposal: ['not_submitted', 'draft', 'awaiting_review', 'approved', 'changes_requested', 'assessment_incomplete'],
  warmup: ['not_submitted', 'draft', 'awaiting_review', 'approved', 'changes_requested', 'assessment_incomplete'],
  evaluation: ['awaiting_review', 'approved', 'changes_requested'],
  build: ['not_submitted', 'draft', 'awaiting_review', 'approved', 'changes_requested', 'assessment_incomplete'],
  completed: ['completed'], disqualified: ['disqualified'], unconfigured: ['unconfigured'],
};
export interface TeamProgrammeProgress {
  key: TeamProgrammeStage;
  number: number | null;
  name: string;
  state: TeamStageState;
  publication: 'published' | 'unpublished' | null;
  /** A submitted proposal can unlock warmup while its approval is pending. */
  warmupAvailable?: boolean;
}
