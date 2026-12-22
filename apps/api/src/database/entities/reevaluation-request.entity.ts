import { Evaluation, EvaluationJob } from "./evaluation.entity";
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { BaseEntity } from "./base.entity";
import { Team } from "./team.entity";
import { Submission, Stage } from "./stage.entity";
import { Participant } from "./participant.entity";
import { User } from "./user.entity";
@Entity("reevaluation_requests")
@Check("reevaluation_requests_reason_check", "length(btrim(reason)) BETWEEN 10 AND 2000")
@Check("reevaluation_requests_status_check", "status IN ('pending','re_enqueued','human_review','completed','declined')")
@Index("reevaluation_history", ["teamId", "stageId", "createdAt"])
@Index("reevaluation_open_team_stage", ["teamId", "stageId"], { unique: true, where: "status IN ('pending','human_review') AND deleted_at IS NULL" })
export class ReevaluationRequest extends BaseEntity {
  @Column("uuid", { name: "team_id" }) teamId: string;
  @ManyToOne(() => Team) @JoinColumn({ name: "team_id", foreignKeyConstraintName: "reevaluation_requests_team_id_fkey" }) team: Team;
  @Column("uuid", { name: "stage_id" }) stageId: string;
  @ManyToOne(() => Stage) @JoinColumn({ name: "stage_id", foreignKeyConstraintName: "reevaluation_requests_stage_id_fkey" }) stage: Stage;
  @Column("uuid", { name: "requested_by" }) requestedBy: string;
  @ManyToOne(() => Participant) @JoinColumn({ name: "requested_by", foreignKeyConstraintName: "reevaluation_requests_requested_by_fkey" }) requester: Participant;
  @Column("uuid", { name: "submission_id" }) submissionId: string;
  @ManyToOne(() => Submission) @JoinColumn({ name: "submission_id", foreignKeyConstraintName: "reevaluation_requests_submission_id_fkey" }) submission: Submission;
  @Column("integer", { name: "submission_version" }) submissionVersion: number;
  @Column("uuid", { name: "brief_assignment_id", nullable: true }) briefAssignmentId: string | null;
  @Column("text") reason: string;
  @Column("varchar", { default: "pending" }) status: string;
  @Column("uuid", { name: "reviewed_by", nullable: true }) reviewedBy: string | null;
  @ManyToOne(() => User) @JoinColumn({ name: "reviewed_by", foreignKeyConstraintName: "reevaluation_requests_reviewed_by_fkey" }) reviewer: User;
  @Column("timestamptz", { name: "reviewed_at", nullable: true }) reviewedAt: Date | null;
  @Column("text", { nullable: true }) notes: string | null;
  @Column("uuid", { name: "job_id", nullable: true }) jobId: string | null;
  @ManyToOne(() => EvaluationJob) @JoinColumn({ name: "job_id", foreignKeyConstraintName: "reevaluation_requests_job_id_fkey" }) job: EvaluationJob;
  @Column("uuid", { name: "evaluation_id", nullable: true }) evaluationId: string | null;
  @ManyToOne(() => Evaluation) @JoinColumn({ name: "evaluation_id", foreignKeyConstraintName: "reevaluation_requests_evaluation_id_fkey" }) evaluation: Evaluation;
}
