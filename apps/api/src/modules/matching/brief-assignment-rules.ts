import { MATCHING_SECTOR_OPTIONS, TeamBriefPreference } from "@acmp/shared";
import { Team, TeamStatus, TeamMemberStatus } from "@/database/entities/team.entity";
import { Cohort } from "@/database/entities/cohort.entity";

export function assignmentTeamIssue(team: Team, cohort: Pick<Cohort, "teamSizeMin" | "teamSizeMax"> & Partial<Pick<Cohort, "status">> = team.cohort || {}): string | null {
  if (cohort.status && cohort.status !== "active") return "Cohort must be active for brief assignment";
  if (![TeamStatus.FORMING, TeamStatus.ACTIVE].includes(team.status)) return "Team is no longer eligible for brief assignment";
  if (team.briefId) return "Team already has a brief assigned";
  if (team.briefPreference === TeamBriefPreference.OWN) return "Team is creating its own brief";
  const members = team.members.filter(member => member.status === TeamMemberStatus.CONFIRMED);
  const minimum = Math.max(3, cohort.teamSizeMin || 3), maximum = Math.min(5, cohort.teamSizeMax || 5);
  if (members.length < minimum || members.length > maximum) return `Team must have ${minimum}–${maximum} confirmed members`;
  if (new Set(members.map(member => member.participantId)).size !== members.length) return "Team has duplicate members";
  if (members.some(member => !member.participant || member.participant.cohortId !== team.cohortId)) return "Every confirmed member must belong to this cohort";
  if (members.some(member => member.participant.status === "inactive" || member.participant.programmeOptedOut)) return "Team includes an inactive or opted-out participant";
  // Builder and learning certification gates belong to registration/progression.
  // Allocation must not undo the stored staff builder policy or impose Python.
  return null;
}

export const effectiveBriefCapacity = (maximum: number, override?: number) =>
  Math.max(0, Math.min(maximum, override ?? maximum));

const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const sectorAliases = new Map<string, string>(MATCHING_SECTOR_OPTIONS.flatMap(option => [[key(option.value), option.value], [key(option.label), option.value]]));
for (const [alias, sector] of Object.entries({ healthcare: "health", "legal services": "legal", "local municipal government": "public_service", "local government": "public_service", "municipal government": "public_service", "public services": "public_service", "mining oil gas": "mining_manufacturing", "mining oil and gas": "mining_manufacturing", mining: "mining_manufacturing", manufacturing: "mining_manufacturing" })) sectorAliases.set(alias, sector);
/** Known ATF sector labels only; unknown verticals retain exact legacy ID matching. */
export const matchingSectorForVertical = (name?: string) => name ? sectorAliases.get(key(name)) : undefined;
