import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { BaseEntity } from "./base.entity";
import { User } from "./user.entity";
import { Participant } from "./participant.entity";
import { RefreshToken } from "./refresh-token.entity";

@Entity("participant_view_sessions")
@Index("participant_view_staff_expiry", ["staffId", "expiresAt"])
export class ParticipantViewSession extends BaseEntity {
  @Column("uuid", { name: "staff_id" }) staffId: string;
  @Column("uuid", { name: "staff_session_id" }) staffSessionId: string;
  @Column("uuid", { name: "participant_id" }) participantId: string;
  @ManyToOne(() => User, { onDelete: "CASCADE", nullable: false })
  @JoinColumn({ name: "staff_id", foreignKeyConstraintName: "participant_view_sessions_staff_id_fkey" }) staff: User;
  @ManyToOne(() => RefreshToken, { onDelete: "CASCADE", nullable: false })
  @JoinColumn({ name: "staff_session_id", foreignKeyConstraintName: "participant_view_sessions_staff_session_id_fkey" }) staffSession: RefreshToken;
  @ManyToOne(() => Participant, { onDelete: "CASCADE", nullable: false })
  @JoinColumn({ name: "participant_id", foreignKeyConstraintName: "participant_view_sessions_participant_id_fkey" }) participant: Participant;
  @Column("timestamptz", { name: "expires_at" }) expiresAt: Date;
  @Column("timestamptz", { name: "ended_at", nullable: true }) endedAt: Date | null;
}
