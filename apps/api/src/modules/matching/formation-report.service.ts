import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import {
  FORMATION_REPORT_REASONS, FormationContact, FormationReport, FormationReportFilters, FormationReportReason, FormationReportRow,
  formationBuilderStatus, countsAsFormationBuilder, hasNonComputingStudy, participantTeamIssues,
  MATCHING_ROLE_OPTIONS, MATCHING_SECTOR_OPTIONS, MATCHING_TEAM_STATUS_OPTIONS, matchingOptionLabel,
} from '@acmp/shared';
import { Cohort } from '@/database/entities/cohort.entity';
import { Participant, ParticipantStatus } from '@/database/entities/participant.entity';
import { TeamMember, TeamMemberStatus, TeamRole, TeamStatus } from '@/database/entities/team.entity';
import { resolveCohortTeamDeadlines } from '@/common/services/cohort-team-deadlines';
import { TeamFormationService } from './team-formation.service';
import { TeamFormationPreviewDto } from './dto/team-formation.dto';

const iso = (value: Date | string | null | undefined) => value ? new Date(value).toISOString() : null;
const millisecondsPerDay = 24 * 60 * 60 * 1000;
const pendingReleaseSelection = `FROM team_members member
  JOIN teams team ON team.id = member.team_id AND team.deleted_at IS NULL
  JOIN participants participant ON participant.id = member.participant_id AND participant.deleted_at IS NULL
  WHERE team.cohort_id = $1 AND participant.cohort_id = $1
    AND member.status = 'pending' AND member.deleted_at IS NULL
    AND COALESCE(member.joined_at, member.created_at) <= ($2::timestamptz AT TIME ZONE 'UTC')`;
const contact = (p?: Participant): FormationContact | null => p ? {
  id: p.id, participantId: p.participantId, name: `${p.firstName} ${p.lastName}`, email: p.email,
  phone: p.phoneNumber || null, whatsapp: p.whatsappNumber || null,
} : null;

export interface FormationReportSnapshot {
  cohort: Cohort; participants: Participant[]; memberships: TeamMember[]; preview: TeamFormationPreviewDto | null; now: Date;
}

/** Pure classification shared by pagination and exports; every person occurs in exactly one reason. */
export function buildFormationReport(snapshot: FormationReportSnapshot, filters: FormationReportFilters = {}) {
  const { cohort, participants, memberships, preview, now } = snapshot;
  const people = new Map(participants.map(p => [p.id, p]));
  const byPerson = new Map<string, TeamMember[]>(), byTeam = new Map<string, TeamMember[]>();
  for (const member of memberships) {
    if (member.deletedAt) continue;
    byPerson.set(member.participantId, [...(byPerson.get(member.participantId) || []), member]);
    byTeam.set(member.teamId, [...(byTeam.get(member.teamId) || []), member]);
  }
  const validTeam = (m: TeamMember) => m.team && !m.team.deletedAt && m.team.cohortId === cohort.id;
  const currentMembers = (id: string) => byPerson.get(id) || [];
  const confirmed = new Set(participants.filter(p => currentMembers(p.id).some(m => validTeam(m) && m.status === TeamMemberStatus.CONFIRMED)).map(p => p.id));
  const previewUsable = !!preview && preview.cohortId === cohort.id &&
    (!preview.cohortVersion || preview.cohortVersion === iso(cohort.updatedAt)) &&
    preview.deadlineVersion === cohort.teamRuleDeadlineVersion &&
    preview.proposedBackfills.every(backfill => { const target = byTeam.get(backfill.teamId)?.[0]?.team; return !!target && !target.deletedAt && target.recruitmentOpen !== false; }) &&
    Object.entries(preview.sourceVersions || {}).every(([id, version]) => {
      const person = people.get(id);
      return !!person && JSON.stringify([iso(person.updatedAt), iso(person.preference?.updatedAt)]) === version;
    }) && [...preview.proposedTeams.flatMap(t => t.participantIds), ...preview.proposedBackfills.flatMap(t => t.participantIdsToAdd), ...preview.unassignedParticipantIds].every(id => !currentMembers(id).length);
  const placements = new Map<string, { reason: FormationReportReason; team: FormationReportRow['team'] }>();
  const teamDetails = (member: TeamMember): FormationReportRow['team'] => {
    if (!validTeam(member)) return null;
    const roster = byTeam.get(member.teamId) || [];
    const lead = roster.find(m => m.status === TeamMemberStatus.CONFIRMED && m.role === TeamRole.LEAD);
    const coLead = roster.find(m => m.status === TeamMemberStatus.CONFIRMED && m.role === TeamRole.CO_LEAD);
    return { id: member.teamId, name: member.team.name, proposed: false,
      confirmedMembers: roster.filter(m => m.status === TeamMemberStatus.CONFIRMED).length,
      pendingMembers: roster.filter(m => m.status === TeamMemberStatus.PENDING).length,
      lead: contact(lead && people.get(lead.participantId)), coLead: contact(coLead && people.get(coLead.participantId)) };
  };
  if (previewUsable && preview) {
    for (const team of preview.proposedTeams) for (const id of team.participantIds) placements.set(id, { reason: 'proposed_team', team: {
      id: null, name: team.suggestedName, proposed: true, confirmedMembers: 0, pendingMembers: team.participantIds.length,
      lead: contact(people.get(team.leadParticipantId)), coLead: contact(people.get(team.coLeadParticipantId)),
    } });
    for (const team of preview.proposedBackfills) for (const id of team.participantIdsToAdd) {
      const member = (byTeam.get(team.teamId) || [])[0];
      placements.set(id, { reason: 'proposed_backfill', team: member ? teamDetails(member) : null });
    }
  }
  const unassigned = new Set(previewUsable ? preview?.unassignedParticipantIds : []);
  const allRows: FormationReportRow[] = [];
  for (const p of participants) {
    if (confirmed.has(p.id)) continue;
    const pref = p.preference;
    const members = currentMembers(p.id).sort((a, b) => (iso(a.joinedAt) || '').localeCompare(iso(b.joinedAt) || '') || a.id.localeCompare(b.id));
    const member = members[0];
    const issues = participantTeamIssues(p, cohort).map(issue => issue.message);
    let reason: FormationReportReason;
    if (members.length > 1 || (member && (!validTeam(member) || member.team.status === TeamStatus.DISQUALIFIED || member.status !== TeamMemberStatus.PENDING || p.programmeOptedOut || p.status === ParticipantStatus.INACTIVE))) {
      reason = 'membership_review'; issues.push('Review the existing membership before making another assignment.');
    } else if (member) reason = 'pending_approval';
    else if (p.programmeOptedOut) reason = 'opted_out';
    else if (p.status === ParticipantStatus.INACTIVE) reason = 'inactive';
    else if (!p.onboardingComplete) reason = 'onboarding_incomplete';
    else if (!pref?.matchingProfileCompletedAt) reason = 'matching_incomplete';
    else if (p.learningHalfwayReached !== true) reason = 'learning_incomplete';
    else if (issues.length) reason = 'profile_incomplete';
    else if (p.status !== ParticipantStatus.READY) reason = 'status_review';
    else if (pref.teamStatus === 'full_team') reason = 'full_team';
    else reason = placements.get(p.id)?.reason || (unassigned.has(p.id) ? 'matching_constraints' : 'ready_to_match');
    const since = member?.status === TeamMemberStatus.PENDING ? iso(member.joinedAt || member.createdAt) : null;
    const team = member ? teamDetails(member) : placements.get(p.id)?.team || null;
    if (member && !team?.lead) issues.push('A confirmed team lead is unavailable; staff must review the team.');
    allRows.push({ participant: { ...contact(p)!, country: p.country, group: p.group || null, institution: p.institution || null, status: p.status, onboardingComplete: p.onboardingComplete },
      reason, issues, team, pendingSince: since, waitingDays: since ? Math.max(0, Math.floor((now.getTime() - Date.parse(since)) / millisecondsPerDay)) : null,
      matching: { preferredRole: pref?.preferredRole || null, firstChoiceSector: pref?.firstChoiceSector || null, backupSector: pref?.backupSector || null,
        teamStatus: pref?.teamStatus || null, crossCountryWilling: pref?.crossCountryWilling ?? null, availabilityNotes: pref?.availabilityNotes || null, completedAt: iso(pref?.matchingProfileCompletedAt) },
      builder: { status: formationBuilderStatus(p), counted: countsAsFormationBuilder(p, previewUsable ? preview?.configUsed.builderEligibility : cohort.formationDefaults?.builderEligibility),
        language: (p.preferredLanguage === 'Other' ? p.otherLanguage : p.preferredLanguage) || null, proficiency: p.languageProficiency || null,
        development: p.developmentExperience ?? null, testing: p.testingExperience ?? null, deployment: p.deploymentExperience ?? null, confirmed: p.builderConfirm === true },
      learning: { halfway: p.learningHalfwayReached ?? null, finished: p.learningFinishedAllLessons ?? null, certificate: p.learningCertificateIssued ?? null, nonComputing: hasNonComputingStudy(p) } });
  }
  const readyRows = allRows.filter(r => r.participant.status === ParticipantStatus.READY);
  const scopeRows = filters.scope === 'all' ? allRows : readyRows;
  const search = filters.search?.trim().toLocaleLowerCase();
  const contextRows = scopeRows.filter(r => (!filters.previewUnassigned || unassigned.has(r.participant.id)) && (!filters.minWaitingDays || (r.waitingDays != null && r.waitingDays >= filters.minWaitingDays)) &&
    (!filters.country || r.participant.country === filters.country) && (!filters.group || r.participant.group === filters.group) && (!search ||
    [r.participant.name, r.participant.participantId, r.participant.email, r.team?.name, r.team?.lead?.name, r.team?.lead?.participantId, r.team?.lead?.email, r.team?.coLead?.name, r.team?.coLead?.email].some(v => v?.toLocaleLowerCase().includes(search))));
  const rows = contextRows.filter(r => !filters.reason || r.reason === filters.reason).sort((a, b) =>
    (a.pendingSince || 'z').localeCompare(b.pendingSince || 'z') || a.participant.country.localeCompare(b.participant.country) || a.participant.name.localeCompare(b.participant.name) || a.participant.id.localeCompare(b.participant.id));
  const pending = contextRows.filter(r => r.reason === 'pending_approval');
  const page = filters.page || 1, limit = filters.limit || 25;
  const report: FormationReport = {
    cohortId: cohort.id, cohortName: cohort.name, generatedAt: now.toISOString(), formationOpen: cohort.status === 'active' && (cohort.stageTimingMode === 'rolling' ? cohort.formationOpen : !!cohort.teamRuleDeadlines?.joining && Date.parse(cohort.teamRuleDeadlines.joining) >= now.getTime()),
    preview: preview ? { generatedAt: iso(preview.generatedAt)!, usable: previewUsable, unassignedCount: preview.unassignedParticipantIds.length, message: previewUsable ? 'Preview placements reflect the current source records.' : 'The preview is out of date. Run a fresh preview before relying on its placements.' } : null,
    summary: { totalParticipants: participants.length, confirmedParticipants: confirmed.size, withoutConfirmedTeam: allRows.length,
      readyParticipants: participants.filter(p => p.status === ParticipantStatus.READY).length, readyAwaitingApproval: readyRows.filter(r => r.reason === 'pending_approval').length,
      readyWithoutMembership: readyRows.filter(r => !currentMembers(r.participant.id).length).length, scopeTotal: scopeRows.length,
      awaitingApproval: pending.length, withoutMembership: contextRows.filter(r => !currentMembers(r.participant.id).length).length,
      affectedTeams: new Set(pending.map(r => r.team?.id).filter(Boolean)).size, pendingSevenDays: pending.filter(r => r.waitingDays! >= 7).length,
      pendingFourteenDays: pending.filter(r => r.waitingDays! >= 14).length, filteredTotal: rows.length },
    reasons: Object.keys(FORMATION_REPORT_REASONS).map(reason => ({ reason: reason as FormationReportReason, count: contextRows.filter(r => r.reason === reason).length })),
    countries: [...new Set(scopeRows.map(r => r.participant.country))].sort(), groups: [...new Set(scopeRows.map(r => r.participant.group).filter((g): g is string => !!g))].sort(),
    data: rows.slice((page - 1) * limit, page * limit), page, limit, totalPages: Math.ceil(rows.length / limit),
  };
  return { report, rows };
}

export function formationReportCsv(rows: FormationReportRow[], format: 'participants' | 'leads', generatedAt: string) {
  const yesNo = (v: boolean | null) => v == null ? '' : v ? 'Yes' : 'No';
  const contactCells = (c: FormationContact | null) => [c?.participantId, c?.name, c?.email, c?.phone, c?.whatsapp];
  let lines: unknown[][];
  if (format === 'leads') {
    const teams = new Map<string, FormationReportRow[]>();
    for (const row of rows) if (row.reason === 'pending_approval' && row.team?.id) teams.set(row.team.id, [...(teams.get(row.team.id) || []), row]);
    lines = [['Team', 'Team ID', 'Pending participants in export', 'Affected participant IDs', 'Oldest pending since UTC', 'Lead participant ID', 'Lead name', 'Lead email', 'Lead phone', 'Lead WhatsApp', 'Co-lead participant ID', 'Co-lead name', 'Co-lead email', 'Co-lead phone', 'Co-lead WhatsApp', 'Action', 'Snapshot UTC']];
    for (const group of teams.values()) {
      const team = group[0].team!;
      lines.push([team.name, team.id, group.length, group.map(r => r.participant.participantId).join(' | '), group.map(r => r.pendingSince).filter(Boolean).sort()[0],
        ...contactCells(team.lead), ...contactCells(team.coLead), team.lead ? FORMATION_REPORT_REASONS.pending_approval.action : 'A confirmed lead is missing; staff must review this team.', generatedAt]);
    }
  } else {
    lines = [['Participant ID', 'Name', 'Email', 'Phone', 'WhatsApp', 'Country', 'Group', 'Institution', 'Account status', 'Onboarding complete', 'Reason', 'Explanation', 'Recommended action', 'Eligibility issues', 'Team', 'Team ID', 'Confirmed members', 'Pending members', 'Pending since UTC', 'Waiting days',
      'Lead participant ID', 'Lead name', 'Lead email', 'Lead phone', 'Lead WhatsApp', 'Co-lead participant ID', 'Co-lead name', 'Co-lead email', 'Co-lead phone', 'Co-lead WhatsApp',
      'Preferred role', 'First-choice sector', 'Backup sector', 'Declared team status', 'Cross-country willing', 'Availability notes', 'Builder status', 'Counted as builder', 'Preferred language', 'Language proficiency', 'Development', 'Testing', 'Deployment', 'Builder confirmed', 'Non-computing background', 'Halfway reached', 'Lessons finished', 'Learning certificate issued', 'Matching completed UTC', 'Snapshot UTC']];
    for (const r of rows) { const reason = FORMATION_REPORT_REASONS[r.reason]; lines.push([r.participant.participantId, r.participant.name, r.participant.email, r.participant.phone, r.participant.whatsapp, r.participant.country, r.participant.group, r.participant.institution, r.participant.status, yesNo(r.participant.onboardingComplete), reason.label, reason.description, reason.action, r.issues.join(' | '),
      r.team?.name, r.team?.id, r.team?.confirmedMembers, r.team?.pendingMembers, r.pendingSince, r.waitingDays, ...contactCells(r.team?.lead || null), ...contactCells(r.team?.coLead || null),
      matchingOptionLabel(MATCHING_ROLE_OPTIONS, r.matching.preferredRole), matchingOptionLabel(MATCHING_SECTOR_OPTIONS, r.matching.firstChoiceSector), matchingOptionLabel(MATCHING_SECTOR_OPTIONS, r.matching.backupSector), matchingOptionLabel(MATCHING_TEAM_STATUS_OPTIONS, r.matching.teamStatus), yesNo(r.matching.crossCountryWilling), r.matching.availabilityNotes,
      r.builder.status, yesNo(r.builder.counted), r.builder.language, r.builder.proficiency, yesNo(r.builder.development), yesNo(r.builder.testing), yesNo(r.builder.deployment), yesNo(r.builder.confirmed), yesNo(r.learning.nonComputing), yesNo(r.learning.halfway), yesNo(r.learning.finished), yesNo(r.learning.certificate), r.matching.completedAt, generatedAt]); }
  }
  const cell = (v: unknown) => { let text = v == null ? '' : String(v); if (/^[\s]*[=+@\-]/.test(text) || /^[\t\r]/.test(text)) text = `'${text}`; return `"${text.replace(/"/g, '""')}"`; };
  return { csv: '\uFEFF' + lines.map(line => line.map(cell).join(',')).join('\r\n'), total: lines.length - 1, generatedAt };
}

@Injectable()
export class FormationReportService {
  private readonly logger = new Logger(FormationReportService.name);

  constructor(private readonly db: DataSource, private readonly formation: TeamFormationService) {}

  private async collect(cohortId: string, filters: FormationReportFilters) {
    const preview = await this.formation.getTeamFormationPreview(cohortId);
    return this.db.transaction('REPEATABLE READ', async manager => {
      await manager.query('SET TRANSACTION READ ONLY');
      const cohort = await manager.findOneBy(Cohort, { id: cohortId });
      if (!cohort) throw new NotFoundException('Cohort not found');
      await resolveCohortTeamDeadlines(manager, cohort);
      const participants = await manager.find(Participant, { where: { cohortId }, relations: ['preference'] });
      const memberships = participants.length ? await manager.find(TeamMember, { where: { participantId: In(participants.map(p => p.id)) }, relations: ['team'] }) : [];
      return buildFormationReport({ cohort, participants, memberships, preview, now: new Date() }, filters);
    });
  }
  async report(cohortId: string, filters: FormationReportFilters) { return (await this.collect(cohortId, filters)).report; }
  async export(cohortId: string, filters: FormationReportFilters, format: 'participants' | 'leads') {
    const { report, rows } = await this.collect(cohortId, filters);
    return formationReportCsv(rows, format, report.generatedAt);
  }

  async previewPendingRelease(cohortId: string, minWaitingDays: number) {
    const params = await this.pendingReleaseParams(cohortId, minWaitingDays);
    const [{ eligible }] = await this.db.query<{ eligible: number }[]>(`SELECT COUNT(*)::int AS eligible ${pendingReleaseSelection}`, params);
    return { eligible };
  }

  async releasePendingRequests(cohortId: string, minWaitingDays: number) {
    const params = await this.pendingReleaseParams(cohortId, minWaitingDays);
    // Skip requests already being reviewed so a simultaneous approval can finish.
    const [{ released }] = await this.db.query<{ released: number }[]>(`WITH released_requests AS (
      DELETE FROM team_members
      WHERE id IN (SELECT member.id ${pendingReleaseSelection} FOR UPDATE OF member SKIP LOCKED)
        AND status = 'pending' AND deleted_at IS NULL
      RETURNING id
    ) SELECT COUNT(*)::int AS released FROM released_requests`, params);
    if (released) {
      try {
        await this.formation.clearFormationPreviewCache(cohortId);
      } catch (error) {
        this.logger.error(`Could not clear formation preview for cohort ${cohortId} after releasing requests`, error);
      }
    }
    return { released, minWaitingDays };
  }

  private async pendingReleaseParams(cohortId: string, minWaitingDays: number) {
    if (!await this.db.getRepository(Cohort).existsBy({ id: cohortId })) throw new NotFoundException('Cohort not found');
    return [cohortId, new Date(Date.now() - minWaitingDays * millisecondsPerDay).toISOString()];
  }
}
