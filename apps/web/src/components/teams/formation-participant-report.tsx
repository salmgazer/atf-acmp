"use client";
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { BUILDER_STATUS_LABELS, FORMATION_REPORT_REASONS, MATCHING_ROLE_OPTIONS, MATCHING_SECTOR_OPTIONS, matchingOptionLabel, type FormationContact, type FormationReportReason, type FormationReportRow, type FormationReportScope } from '@acmp/shared';
import { downloadFormationReport, formationReportKeys, useFormationReport, usePendingRequestReleasePreview, useReleasePendingRequests } from '@/lib/api/hooks/use-formation-report';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Download, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';

const selectClass = 'h-10 w-full rounded-lg border border-input bg-background px-3 text-sm';
const profile = (id: string) => `/staff/participants/${id}`;
function Contact({ person }: { person: FormationContact | null }) {
  return person ? <div className="space-y-1"><Link className="font-medium text-primary hover:underline" href={profile(person.id)}>{person.name}</Link><p className="break-all text-xs text-muted-foreground">{person.email}</p></div> : <span className="text-muted-foreground">No confirmed lead — staff review needed</span>;
}
function ReportRow({ row }: { row: FormationReportRow }) {
  const reason = FORMATION_REPORT_REASONS[row.reason];
  return <tr className="border-t align-top">
    <td className="p-3"><Link href={profile(row.participant.id)} className="font-medium text-primary hover:underline">{row.participant.name}</Link><p className="text-xs text-muted-foreground">{row.participant.participantId}</p><p className="break-all text-xs text-muted-foreground">{row.participant.email}</p></td>
    <td className="p-3">{row.participant.country}<p className="text-xs text-muted-foreground">{row.participant.group || 'No import group'}</p></td>
    <td className="max-w-xs p-3"><p className="font-medium">{reason.label}</p><details className="mt-2 text-xs"><summary className="cursor-pointer text-primary">Reason, matching and contacts</summary><div className="mt-2 space-y-2"><p>{reason.description}</p><p>{reason.action}</p>{row.issues.map(issue => <p key={issue} className="text-amber-700 dark:text-amber-400">{issue}</p>)}<p>Role: {matchingOptionLabel(MATCHING_ROLE_OPTIONS, row.matching.preferredRole)}</p><p>Sectors: {matchingOptionLabel(MATCHING_SECTOR_OPTIONS, row.matching.firstChoiceSector)} / {matchingOptionLabel(MATCHING_SECTOR_OPTIONS, row.matching.backupSector)}</p><p>{BUILDER_STATUS_LABELS[row.builder.status]} · {row.builder.language || 'Language not recorded'} · {row.builder.proficiency || 'Level not recorded'}</p><p>Cross-country: {row.matching.crossCountryWilling == null ? 'Not answered' : row.matching.crossCountryWilling ? 'Yes' : 'No'}</p><p>Participant phone: {row.participant.phone || 'Not recorded'}</p><p>Participant WhatsApp: {row.participant.whatsapp || 'Not recorded'}</p>{row.team?.lead && <><p>Lead phone: {row.team.lead.phone || 'Not recorded'}</p><p>Lead WhatsApp: {row.team.lead.whatsapp || 'Not recorded'}</p></>}{row.team?.coLead && <><p>Co-lead: <Link href={profile(row.team.coLead.id)} className="text-primary hover:underline">{row.team.coLead.name}</Link></p><p className="break-all">{row.team.coLead.email}</p></>}</div></details></td>
    <td className="p-3">{row.team ? <>{row.team.id ? <Link href={`/staff/teams/${row.team.id}`} className="font-medium hover:underline">{row.team.name}</Link> : <p>{row.team.name} (preview)</p>}<p className="text-xs text-muted-foreground">{row.team.confirmedMembers} confirmed · {row.team.pendingMembers} pending{row.team.proposed ? ' in preview' : ''}</p></> : 'No membership'}</td>
    <td className="p-3">{row.team ? <Contact person={row.team.lead} /> : '—'}</td>
    <td className="whitespace-nowrap p-3">{row.pendingSince ? <><p>{row.waitingDays} days</p><p className="text-xs text-muted-foreground">Since {row.pendingSince.slice(0, 10)}</p></> : '—'}</td>
  </tr>;
}

function ReleasePendingRequests({ cohortId, cohortName, onReleased }: { cohortId: string; cohortName: string; onReleased: () => void }) {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState('');
  const minimum = /^\d+$/.test(days) && Number(days) <= 36500 ? Number(days) : null;
  const preview = usePendingRequestReleasePreview(cohortId, minimum, open);
  const release = useReleasePendingRequests(cohortId);

  function changeOpen(next: boolean) {
    if (release.isPending) return;
    setOpen(next);
    if (!next) setDays('');
  }

  async function confirmRelease() {
    if (minimum === null || !preview.data?.eligible || preview.isFetching || preview.isError || release.isPending) return;
    try {
      const { released } = await release.mutateAsync(minimum);
      toast.success(released ? `Released ${released} pending ${released === 1 ? 'request' : 'requests'}` : 'No pending requests were released');
      setOpen(false);
      setDays('');
      onReleased();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not release pending requests. Please retry.');
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm">Release pending requests</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Return participants to the matching pool</DialogTitle>
          <DialogDescription>
            Release pending team requests across {cohortName} based on how long they have been waiting. Eligible participants can be matched again in the next formation run.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="release-waiting-days">Minimum days waiting</Label>
          <Input id="release-waiting-days" type="number" min={0} max={36500} step={1} value={days} disabled={release.isPending}
            aria-describedby="release-waiting-help" onChange={event => setDays(event.target.value)} />
          <p id="release-waiting-help" className="text-sm text-muted-foreground">Use 0 to release all pending requests in this cohort.</p>
          {minimum !== null && <div className="text-sm" aria-live="polite">
            {preview.isFetching ? 'Checking pending requests…' : preview.isError ? (
              <><span>Could not count pending requests. </span><Button variant="outline" size="sm" onClick={() => void preview.refetch()}>Retry</Button></>
            ) : preview.data && `${preview.data.eligible} ${preview.data.eligible === 1 ? 'request qualifies' : 'requests qualify'} for release.`}
          </div>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => changeOpen(false)} disabled={release.isPending}>Cancel</Button>
          <Button onClick={() => void confirmRelease()} disabled={!preview.data?.eligible || preview.isFetching || preview.isError || release.isPending}>
            {release.isPending ? 'Releasing…' : 'Confirm release'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function FormationParticipantReport({ cohortId }: { cohortId: string }) {
  const [scope, setScope] = useState<FormationReportScope>('ready'), [reason, setReason] = useState<FormationReportReason | undefined>();
  const [country, setCountry] = useState(''), [group, setGroup] = useState(''), [search, setSearch] = useState(''), [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1), [exporting, setExporting] = useState(false);
  const [previewUnassigned, setPreviewUnassigned] = useState(false), [minWaitingDays, setMinWaitingDays] = useState(0);
  const cache = useQueryClient();
  useEffect(() => { if (search === debounced) return; const timer = setTimeout(() => { setDebounced(search); setPage(1); }, 300); return () => clearTimeout(timer); }, [search, debounced]);
  const filters = { scope, reason, country, group, search: debounced, previewUnassigned, minWaitingDays, page, limit: 25 };
  const query = useFormationReport(cohortId, filters), data = query.data;
  async function exportCsv(format: 'participants' | 'leads') {
    setExporting(true);
    try { const count = await downloadFormationReport(cohortId, filters, format); toast.success(`Exported ${count} ${format === 'leads' ? 'team contacts' : 'participants'}`); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Export failed. Please retry.'); }
    finally { setExporting(false); }
  }
  return <section aria-label="Participant formation breakdown" className="min-w-0 space-y-4">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0 flex-1"><h2 className="font-semibold">Participant follow-up</h2><p className="text-sm text-muted-foreground">One reason per participant without a confirmed team. Pending memberships are reserved from further matching.</p></div><Button className="self-start" variant="outline" size="sm" disabled={query.isFetching} onClick={() => void cache.invalidateQueries({ queryKey: formationReportKeys.all })}><RefreshCw className="mr-2 h-4 w-4" />Refresh breakdown</Button></div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><div><Label htmlFor="formation-report-scope">Participants to review</Label><select id="formation-report-scope" className={selectClass} value={scope} onChange={e => { setScope(e.target.value as FormationReportScope); setReason(undefined); setCountry(''); setGroup(''); setPreviewUnassigned(false); setMinWaitingDays(0); setPage(1); }}><option value="ready">Ready participants</option><option value="all">All participants</option></select></div><div><Label htmlFor="formation-report-country">Participant country</Label><select id="formation-report-country" className={selectClass} value={country} onChange={e => { setCountry(e.target.value); setPage(1); }}><option value="">All countries</option>{data?.countries.map(c => <option key={c}>{c}</option>)}</select></div><div><Label htmlFor="formation-report-group">Participant import group</Label><select id="formation-report-group" className={selectClass} value={group} onChange={e => { setGroup(e.target.value); setPage(1); }}><option value="">All import groups</option>{data?.groups.map(g => <option key={g}>{g}</option>)}</select></div><div><Label htmlFor="formation-report-search">Search people or teams</Label><Input id="formation-report-search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, email, ID or team" /></div></div>
    <div className="flex flex-wrap items-center gap-4"><label className="flex items-center gap-2 text-sm"><Checkbox checked={previewUnassigned} disabled={!data?.preview?.usable && !previewUnassigned} onCheckedChange={value => { setPreviewUnassigned(value === true); setReason(undefined); setPage(1); }} />Only participants unassigned by the current preview{data?.preview?.usable ? ` (${data.preview.unassignedCount})` : ''}</label><div className="grid gap-2 sm:flex sm:items-center"><Label className="whitespace-nowrap" htmlFor="formation-report-waiting">Minimum waiting time</Label><select id="formation-report-waiting" className={`${selectClass} sm:w-44`} value={minWaitingDays} onChange={e => { setMinWaitingDays(Number(e.target.value)); setPage(1); }}><option value="0">Any duration</option><option value="7">7 days</option><option value="14">14 days</option><option value="30">30 days</option></select></div></div>
    {query.isError ? <div role="alert">Could not load the breakdown. <Button variant="outline" onClick={() => void query.refetch()}>Retry</Button></div> : !data ? <p role="status"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading participant breakdown…</p> : <>
      <div className="grid grid-cols-2 gap-3 rounded-lg border p-3 text-sm sm:grid-cols-4"><p><strong>{data.summary.scopeTotal}</strong> in selected scope</p><p><strong>{data.summary.awaitingApproval}</strong> awaiting approval</p><p><strong>{data.summary.withoutMembership}</strong> without membership</p><p><strong>{data.summary.affectedTeams}</strong> teams to contact</p></div>
      <p className="text-xs text-muted-foreground">{data.summary.pendingSevenDays} pending at least 7 days, including {data.summary.pendingFourteenDays} at least 14 days. Counts reflect the active filters. Click a reason to view and export that group.</p>
      {!data.formationOpen && <p role="status" className="rounded-lg border p-3 text-sm">Team formation is currently closed. Staff can still review the breakdown and export contacts.</p>}
      {data.preview && !data.preview.usable && <p role="status" className="rounded-lg border border-amber-500 p-3 text-sm">{data.preview.message}</p>}
      {previewUnassigned && !data.preview?.usable && <p role="status" className="text-sm">Clear the preview-only filter or run a fresh preview to see participants.</p>}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Reasons for follow-up"><Button variant={!reason ? 'default' : 'outline'} size="sm" aria-pressed={!reason} onClick={() => { setReason(undefined); setPage(1); }}>All reasons ({data.reasons.reduce((n, r) => n + r.count, 0)})</Button>{data.reasons.filter(r => r.count > 0).map(r => <Button key={r.reason} size="sm" variant={reason === r.reason ? 'default' : 'outline'} aria-pressed={reason === r.reason} onClick={() => { setReason(r.reason); setPage(1); }}>{FORMATION_REPORT_REASONS[r.reason].label} ({r.count})</Button>)}</div>
      {reason && <p className="rounded-lg bg-muted p-3 text-sm">{FORMATION_REPORT_REASONS[reason].description} {FORMATION_REPORT_REASONS[reason].action}</p>}
      <div className="flex flex-wrap items-center gap-2"><Button variant="outline" size="sm" disabled={exporting || !data.summary.filteredTotal || query.isFetching || search !== debounced} onClick={() => exportCsv('participants')}><Download className="mr-2 h-4 w-4" />Export filtered participants ({data.summary.filteredTotal})</Button>{reason === 'pending_approval' && <Button variant="outline" size="sm" disabled={exporting || !data.summary.filteredTotal || query.isFetching || search !== debounced} onClick={() => exportCsv('leads')}><Download className="mr-2 h-4 w-4" />Export team-lead contacts</Button>}<ReleasePendingRequests cohortId={cohortId} cohortName={data.cohortName} onReleased={() => setPage(1)} /><span className="text-xs text-muted-foreground">Exports include all filtered results, not only this page.</span></div>
      <div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[1000px] text-left text-sm"><thead className="bg-muted"><tr>{['Participant', 'Country / import group', 'Reason', 'Team', 'Team lead', 'Waiting'].map(label => <th key={label} className="p-3 font-medium">{label}</th>)}</tr></thead><tbody>{data.data.map(row => <ReportRow key={row.participant.id} row={row} />)}{!data.data.length && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">No participants match these filters.</td></tr>}</tbody></table></div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><p>Page {data.page} of {Math.max(1, data.totalPages)} · {data.summary.filteredTotal} participants</p><div className="flex gap-2"><Button size="sm" variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage(p => p - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={page >= data.totalPages || query.isFetching} onClick={() => setPage(p => p + 1)}>Next</Button></div></div>
      <p className="text-xs text-muted-foreground">Snapshot: {data.generatedAt.replace('T', ' ').slice(0, 19)} UTC. Refresh after reviewing requests or editing profiles.</p>
    </>}
  </section>;
}
