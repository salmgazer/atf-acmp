import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { BaseEntity } from "./base.entity";
import { Team } from "./team.entity";
import { Stage, TeamStageTiming } from "./stage.entity";
import { Participant } from "./participant.entity";
import { User } from "./user.entity";

export enum StageExtensionStatus { PENDING = "pending", APPROVED = "approved", DECLINED = "declined" }

@Entity("stage_extension_requests")
@Check("stage_extension_requested_days", "requested_days BETWEEN 1 AND 3650")
@Check("stage_extension_decision", "(status = 'pending' AND resolved_by IS NULL AND resolved_at IS NULL AND approved_days IS NULL AND deadline_after IS NULL) OR (status = 'declined' AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND approved_days IS NULL AND deadline_after IS NULL) OR (status = 'approved' AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND approved_days IS NOT NULL AND approved_days BETWEEN 1 AND 3650 AND deadline_after IS NOT NULL)")
@Check("stage_extension_reason", "length(btrim(reason)) BETWEEN 1 AND 2000")
@Index("stage_extension_pending_clock", ["timingId"], { unique: true, where: "status = 'pending' AND deleted_at IS NULL" })
@Index("stage_extension_team_stage", ["teamId", "stageId", "createdAt"])
export class StageExtensionRequest extends BaseEntity {
  @Column("uuid", { name: "team_id" }) teamId: string;
  @ManyToOne(() => Team, { onDelete: "CASCADE", nullable: false }) @JoinColumn({ name: "team_id", foreignKeyConstraintName: "extension_team_fk" }) team: Team;
  @Column("uuid", { name: "stage_id" }) stageId: string;
  @ManyToOne(() => Stage, { onDelete: "CASCADE", nullable: false }) @JoinColumn({ name: "stage_id", foreignKeyConstraintName: "extension_stage_fk" }) stage: Stage;
  @Column("uuid", { name: "timing_id" }) timingId: string;
  @ManyToOne(() => TeamStageTiming, { onDelete: "CASCADE", nullable: false }) @JoinColumn({ name: "timing_id", foreignKeyConstraintName: "extension_timing_fk" }) timing: TeamStageTiming;
  @Column("uuid", { name: "requested_by" }) requestedBy: string;
  @ManyToOne(() => Participant, { onDelete: "RESTRICT", nullable: false }) @JoinColumn({ name: "requested_by", foreignKeyConstraintName: "extension_requester_fk" }) requester: Participant;
  @Column("text") reason: string;
  @Column("integer", { name: "requested_days" }) requestedDays: number;
  @Column("varchar", { length: 16, default: StageExtensionStatus.PENDING }) status: StageExtensionStatus;
  @Column("timestamptz", { name: "deadline_before" }) deadlineBefore: Date;
  @Column("timestamptz", { name: "deadline_after", nullable: true }) deadlineAfter: Date | null;
  @Column("integer", { name: "approved_days", nullable: true }) approvedDays: number | null;
  @Column("uuid", { name: "resolved_by", nullable: true }) resolvedBy: string | null;
  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true }) @JoinColumn({ name: "resolved_by", foreignKeyConstraintName: "extension_reviewer_fk" }) reviewer: User | null;
  @Column("timestamptz", { name: "resolved_at", nullable: true }) resolvedAt: Date | null;
  @Column("text", { nullable: true }) notes: string | null;
}
