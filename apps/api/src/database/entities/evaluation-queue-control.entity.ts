import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from "typeorm";
import { Cohort } from "./cohort.entity";
import { Stage } from "./stage.entity";

/** One explicitly activated cohort/stage at a time. Absence of a row is inactive. */
@Entity("evaluation_queue_control")
@Check("evaluation_queue_control_id_check", "(id)::text = 'global'::text")
export class EvaluationQueueControl {
  @PrimaryColumn({ type: "varchar", length: 16 }) id: string;
  @Column({ name: "is_active", default: false }) isActive: boolean;
  @Column({ name: "cohort_id", type: "uuid", nullable: true }) cohortId: string | null;
  @Column({ name: "stage_id", type: "uuid", nullable: true }) stageId: string | null;
  @ManyToOne(() => Cohort, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "cohort_id", foreignKeyConstraintName: "evaluation_queue_control_cohort_id_fkey" }) cohort?: Cohort | null;
  @ManyToOne(() => Stage, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "stage_id", foreignKeyConstraintName: "evaluation_queue_control_stage_id_fkey" }) stage?: Stage | null;
  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" }) updatedAt: Date;
}

export function evaluationScopeIsActive(control: EvaluationQueueControl | null | undefined, scope: { cohortId: string; stageId: string }): boolean {
  return !!control?.isActive && control.cohortId === scope.cohortId && control.stageId === scope.stageId;
}
