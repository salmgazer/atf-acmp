import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { BaseEntity } from "./base.entity";
import { Team } from "./team.entity";
import { Brief } from "./brief.entity";
import { Participant } from "./participant.entity";

@Entity("brief_undertaking_acceptances")
@Index("brief_undertaking_team_assignment", ["teamId", "assignmentId"])
@Check("brief_undertaking_acceptances_age_confirmed_check", "age_confirmed")
@Check("brief_undertaking_acceptances_information_confirmed_check", "information_confirmed")
@Check("brief_undertaking_acceptances_terms_accepted_check", "terms_accepted")
@Check("brief_undertaking_document_hash", "document_sha256 ~ '^[a-f0-9]{64}$'")
@Check("brief_undertaking_version_nonempty", "length(btrim(document_version)) > 0")
@Check("brief_undertaking_name_nonempty", "length(btrim(participant_name)) > 0")
@Index("brief_undertaking_participant_assignment_version", ["participantId", "assignmentId", "documentVersion"], { unique: true })
export class BriefUndertakingAcceptance extends BaseEntity {
  @Column({ name: "participant_id", type: "uuid" }) participantId: string;
  @ManyToOne(() => Participant, { onDelete: "RESTRICT" }) @JoinColumn({ name: "participant_id", foreignKeyConstraintName: "brief_undertaking_acceptances_participant_id_fkey" }) participant: Participant;
  @Column({ name: "team_id", type: "uuid" }) teamId: string;
  @ManyToOne(() => Team, { onDelete: "RESTRICT" }) @JoinColumn({ name: "team_id", foreignKeyConstraintName: "brief_undertaking_acceptances_team_id_fkey" }) team: Team;
  @Column({ name: "brief_id", type: "uuid" }) briefId: string;
  @ManyToOne(() => Brief, { onDelete: "RESTRICT" }) @JoinColumn({ name: "brief_id", foreignKeyConstraintName: "brief_undertaking_acceptances_brief_id_fkey" }) brief: Brief;
  @Column({ name: "assignment_id", type: "uuid" }) assignmentId: string;
  @Column({ name: "participant_name", type: "text" }) participantName: string;
  @Column({ name: "participant_code", type: "text" }) participantCode: string;
  @Column({ name: "team_name", type: "text" }) teamName: string;
  @Column({ name: "brief_title", type: "text" }) briefTitle: string;
  @Column({ name: "document_version", length: 40 }) documentVersion: string;
  @Column({ name: "document_sha256", length: 64 }) documentSha256: string;
  @Column({ name: "age_confirmed" }) ageConfirmed: boolean;
  @Column({ name: "information_confirmed" }) informationConfirmed: boolean;
  @Column({ name: "terms_accepted" }) termsAccepted: boolean;
  @Column({ name: "accepted_at", type: "timestamptz", default: () => "now()" }) acceptedAt: Date;
  @Column({ name: "ip_address", type: "varchar", length: 100, nullable: true }) ipAddress: string | null;
  @Column({ name: "user_agent", type: "text", nullable: true }) userAgent: string | null;
}
