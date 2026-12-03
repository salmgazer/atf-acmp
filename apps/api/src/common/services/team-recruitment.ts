import { ATF_TEAM_MAX } from "@acmp/shared";

/** Pending applications reserve backfill places; they do not become confirmed members. */
export function backfillCapacity(team: { cohort?: { teamSizeMax?: number }; members: Array<{ status: string; deletedAt?: Date | null }> }, targetMaximum = ATF_TEAM_MAX) {
  const maximum = Math.min(ATF_TEAM_MAX, team.cohort?.teamSizeMax || ATF_TEAM_MAX, targetMaximum);
  const current = team.members.filter(member => !member.deletedAt);
  const confirmed = current.filter(member => member.status === "confirmed").length;
  const pending = current.filter(member => member.status === "pending").length;
  const reserved = confirmed + pending;
  return { maximum, confirmed, pending, reserved, availableSlots: Math.max(0, maximum - reserved) };
}
