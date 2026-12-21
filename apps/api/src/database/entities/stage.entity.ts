import {
  Entity,
  Column,
  Index,
  Check,
  ManyToOne,
  JoinColumn,
  OneToMany,
} from "typeorm";
import { BaseEntity } from "./base.entity";
import { Cohort } from "./cohort.entity";
import { Team } from "./team.entity";
import { TeamWorkflowStep } from "@acmp/shared";

export enum StageType {
  DOCUMENT = "document",
  VIDEO = "video",
  URL = "url",
  TEXT = "text",
  MIXED = "mixed",
}

export enum SubmissionStatus {
  DRAFT = "draft",
  SUBMITTED = "submitted",
  LATE = "late",
  PENDING_APPROVAL = "pending_approval",
  APPROVED = "approved",
  REJECTED = "rejected",
  EVALUATED = "evaluated",
}

export interface StageRequirements {
  exerciseUrl?: string;
  /** Compatibility for verified work after display-only instruction changes. */
  warmupAcceptedConfigHashes?: string[];
  minimumConsultations?: number;
  proposalAiAutoApproval?: boolean;
  documentRequired?: boolean;
  documentMaxSize?: number; // in MB
  documentTypes?: string[]; // ['pdf', 'docx']
  videoRequired?: boolean;
  videoMaxDuration?: number; // in seconds
  videoMaxSize?: number; // in MB
  urlRequired?: boolean;
  urlLabel?: string; // e.g., 'GitHub Repository', 'Demo Video'
  githubRequired?: boolean;
  textRequired?: boolean;
  textLabel?: string; // e.g., 'Problem Statement', 'Executive Summary'
  textMinLength?: number;
  textMaxLength?: number;
  additionalFields?: Array<{
    name: string;
    label: string;
    type: "text" | "textarea" | "url";
    required: boolean;
    placeholder?: string;
  }>;
}

@Entity("stages")
@Check("stage_allowed_days_check", "allowed_days BETWEEN 1 AND 3650")
@Index("stages_cohort_workflow_key", ["cohortId", "workflowKey"], { unique: true, where: "deleted_at IS NULL AND workflow_key IS NOT NULL" })
@Index(["cohortId", "number"])
@Index(["cohortId", "isActive"])
export class Stage extends BaseEntity {
  @Column({ name: "previous_stage_id", type: "uuid", nullable: true }) previousStageId: string | null;
  @ManyToOne(() => Stage, { nullable: true, onDelete: "RESTRICT" })
  @JoinColumn({ name: "previous_stage_id", foreignKeyConstraintName: "stage_previous_stage_fk" }) previousStage?: Stage | null;
  @Column({ name: "allowed_days", type: "integer", nullable: true }) allowedDays: number | null;
  @Column({ name: "allowance_history", type: "jsonb", default: [] })
  allowanceHistory: Array<{ effectiveAt: string; days: number }>;
  teamTiming?: { mode: "rolling"; startedAt: string | null; dueAt: string | null; completedAt: string | null; allowedDays: number | null; previousStageId: string | null; previousStageName: string | null; unlocked: boolean };
  @Column({ name: "workflow_key", type: "varchar", length: 20, nullable: true })
  workflowKey?: TeamWorkflowStep | null;
  @Column({ name: "cohort_id" })
  cohortId: string;

  @ManyToOne(() => Cohort)
  @JoinColumn({ name: "cohort_id" })
  cohort: Cohort;

  @Column()
  number: number;

  @Column()
  name: string;

  @Column({ type: "text", nullable: true })
  description?: string;

  @Column({ type: "text", nullable: true })
  instructions?: string;

  @Column({ type: "enum", enum: StageType, default: StageType.MIXED })
  type: StageType;

  @Column({ name: "start_date", type: "timestamptz", nullable: true })
  startDate?: Date | null;

  @Column({ type: "timestamptz" })
  deadline: Date;

  @Column({ type: "jsonb", default: {} })
  requirements: StageRequirements;

  @Column({ name: "weight_percentage", type: "decimal", precision: 5, scale: 2, default: 0 })
  weightPercentage: number;

  @Column({ name: "is_active", default: true })
  isActive: boolean;

  @Column({ name: "allow_late_submissions", default: true })
  allowLateSubmissions: boolean;

  @Column({ name: "late_penalty_percentage", type: "decimal", precision: 5, scale: 2, default: 0 })
  latePenaltyPercentage: number;

  @Column({ name: "sort_order", default: 0 })
  sortOrder: number;

  @Column({ name: "unlocks_mentor_claim", default: false })
  unlocksMentorClaim: boolean; // When this stage is completed & evaluated, teams can claim mentors

  @Column({ name: "requires_manual_approval", default: false })
  requiresManualApproval: boolean; // Staff must manually approve submissions before they count as evaluated

  @Column({ name: "requires_ai_evaluation", default: false })
  requiresAiEvaluation: boolean; // Whether this stage should be evaluated by AI

  @Column({ name: "evaluation_prompt", type: "text", nullable: true })
  evaluationPrompt?: string; // Custom AI prompt for evaluating submissions in this stage

  @Column({ name: "evaluation_criteria", type: "jsonb", nullable: true })
  evaluationCriteria?: Array<{ id: string; name: string; description: string; maxScore: number; weight: number }>;

  @OneToMany(() => Submission, (submission) => submission.stage)
  submissions: Submission[];

  /**
   * Check if stage is currently open for submissions
   */
  isOpen(): boolean {
    if (this.teamTiming) return this.isActive && this.teamTiming.unlocked && (!this.teamTiming.dueAt || this.allowLateSubmissions || Date.now() <= Date.parse(this.teamTiming.dueAt));
    const now = new Date();
    if (this.startDate && now < this.startDate) return false;
    if (!this.allowLateSubmissions && now > this.deadline) return false;
    return this.isActive;
  }

  /**
   * Check if current time is past deadline
   */
  isPastDeadline(): boolean {
    if (this.teamTiming) return !!this.teamTiming.dueAt && Date.now() > Date.parse(this.teamTiming.dueAt);
    return new Date() > this.deadline;
  }
}

@Entity("team_stage_timings")
@Index("team_stage_timing_without_brief", ["teamId", "stageId"], { unique: true, where: "context_brief_id IS NULL" })
@Index("team_stage_timing_with_brief", ["teamId", "stageId", "contextBriefId"], { unique: true, where: "context_brief_id IS NOT NULL" })
@Check("team_stage_allowance_check", "allowance_days BETWEEN 1 AND 3650")
@Index("team_stage_timing_due_idx", ["dueAt"], { where: "completed_at IS NULL AND deleted_at IS NULL" })
export class TeamStageTiming extends BaseEntity {
  @Column({ name: "team_id", type: "uuid" }) teamId: string;
  @ManyToOne(() => Team, { onDelete: "CASCADE" }) @JoinColumn({ name: "team_id", foreignKeyConstraintName: "team_timing_team_fk" }) team: Team;
  @Column({ name: "stage_id", type: "uuid" }) stageId: string;
  @ManyToOne(() => Stage, { onDelete: "CASCADE" }) @JoinColumn({ name: "stage_id", foreignKeyConstraintName: "team_timing_stage_fk" }) stage: Stage;
  @Column({ name: "context_brief_id", type: "uuid", nullable: true }) contextBriefId: string | null;
  @Column({ name: "started_at", type: "timestamptz", nullable: true }) startedAt: Date | null;
  @Column({ name: "due_at", type: "timestamptz", nullable: true }) dueAt: Date | null;
  @Column({ name: "completed_at", type: "timestamptz", nullable: true }) completedAt: Date | null;
  @Column({ name: "correction_due_at", type: "timestamptz", nullable: true }) correctionDueAt: Date | null;
  @Column({ name: "allowance_days", type: "integer", nullable: true }) allowanceDays: number | null;
}

@Entity("submissions")
@Index(["teamId", "stageId"], { unique: true })
@Index(["stageId", "status"])
@Index(["submittedAt"])
export class Submission extends BaseEntity {
  /** Computed by the API, never persisted. */
  evaluationStatus?: "processing";
  @Column({ name: "team_id" })
  teamId: string;

  @ManyToOne(() => Team)
  @JoinColumn({ name: "team_id" })
  team: Team;

  @Column({ name: "stage_id" })
  stageId: string;

  @ManyToOne(() => Stage, (stage) => stage.submissions)
  @JoinColumn({ name: "stage_id" })
  stage: Stage;

  @Column({ type: "enum", enum: SubmissionStatus, default: SubmissionStatus.DRAFT })
  status: SubmissionStatus;

  @Column({ type: "jsonb", default: {} })
  content: Record<string, any>;

  @Column({ name: "file_urls", type: "jsonb", default: [] })
  fileUrls: Array<{
    name: string;
    url: string;
    type: string;
    size: number;
    uploadedAt?: string;
  }>;

  @Column({ name: "github_url", nullable: true })
  githubUrl?: string;

  @Column({ name: "video_url", nullable: true })
  videoUrl?: string;

  @Column({ name: "submitted_at", type: "timestamp", nullable: true })
  submittedAt?: Date;

  @Column({ name: "submitted_by", nullable: true })
  submittedBy?: string;

  @Column({ name: "is_late", default: false })
  isLate: boolean;

  @Column({ name: "late_minutes", default: 0 })
  lateMinutes: number;

  // Evaluation fields
  @Column({ type: "decimal", precision: 5, scale: 2, nullable: true })
  score?: number;

  @Column({ name: "evaluated_at", type: "timestamp", nullable: true })
  evaluatedAt?: Date;

  @Column({ name: "evaluated_by", nullable: true })
  evaluatedBy?: string;

  @Column({ name: "evaluation_notes", type: "text", nullable: true })
  evaluationNotes?: string;

  @Column({ type: "jsonb", nullable: true })
  feedback?: {
    warmup?: { passed: boolean; awaitingLiveReview?: boolean; awaitingPublication?: boolean; decisionSource?: "ai" | "human" | "mixed"; evaluationId?: string; publishedAt?: string; minimumCriterionScore?: number; verifiedChecks?: string[]; summary: string; qualityScore?: number; deploymentUrl: string; repositoryUrl: string; submissionVersion: number; briefId: string; checkedAt: string; configHash: string };
    proposalScores?: Record<string, number>;
    proposalDecisionSource?: "ai";
    strengths?: string[];
    improvements?: string[];
    comments?: string;
  };

  // Approval fields (for stages with requiresManualApproval)
  @Column({ name: "approved_at", type: "timestamp", nullable: true })
  approvedAt?: Date;

  @Column({ name: "approved_by", nullable: true })
  approvedBy?: string;

  @Column({ name: "approval_notes", type: "text", nullable: true })
  approvalNotes?: string;

  @Column({ name: "rejected_at", type: "timestamp", nullable: true })
  rejectedAt?: Date;

  @Column({ name: "rejected_by", nullable: true })
  rejectedBy?: string;

  @Column({ name: "rejection_reason", type: "text", nullable: true })
  rejectionReason?: string;

  @Column({ name: "version", default: 1 })
  version: number;

  @Column({ name: "last_saved_at", type: "timestamp", nullable: true })
  lastSavedAt?: Date;
}

@Entity("submission_history")
@Index(["submissionId"])
@Index(["savedAt"])
export class SubmissionHistory extends BaseEntity {
  @Column({ name: "submission_id" })
  submissionId: string;

  @ManyToOne(() => Submission, { onDelete: "CASCADE" })
  @JoinColumn({ name: "submission_id" })
  submission: Submission;

  @Column()
  version: number;

  @Column({ type: "jsonb" })
  content: Record<string, any>;

  @Column({ name: "file_urls", type: "jsonb", default: [] })
  fileUrls: Array<{
    name: string;
    url: string;
    type: string;
    size: number;
  }>;

  @Column({ name: "github_url", nullable: true })
  githubUrl?: string;

  @Column({ name: "video_url", nullable: true })
  videoUrl?: string;

  @Column({ name: "saved_by" })
  savedBy: string;

  @Column({ name: "saved_at", type: "timestamp", default: () => "CURRENT_TIMESTAMP" })
  savedAt: Date;
}
