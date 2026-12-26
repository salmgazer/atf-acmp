'use client';

import { useDeferredValue, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowDownToLine, ArrowRight, BarChart3, Check, ChevronLeft, ChevronRight, CircleHelp, FileText, Loader2, RefreshCw, Search, SlidersHorizontal } from 'lucide-react';
import { ReportMetric, ReportPoint, ReportRow, TEAM_PROGRAMME_STAGES } from '@acmp/shared';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { StaffLayout } from '@/components/layouts/staff-layout';
import { ProtectedRoute } from '@/components/auth/protected-route';
import { Button } from '@/components/ui/button';
import { useStaffCohortStore } from '@/lib/stores';
import { useProgrammeReport, useReportRows, downloadReport, ReportFilters } from '@/lib/api/hooks/use-reports';
import { cn } from '@/lib/utils';

const selectClass = 'h-10 w-full min-w-0 rounded-xl border border-border bg-background px-3 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring';
const panelClass = 'rounded-2xl border border-border bg-card';
const formatMetric = (m: ReportMetric) => m.value == null ? '—' : m.unit === 'usd' ? `$${m.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}` : `${m.value.toLocaleString('en-US', { maximumFractionDigits: 1 })}${m.unit === 'percent' ? '%' : ''}`;

export function ProgrammeReportsPage() {
  const cohortId = useStaffCohortStore(s => s.globalCohortId);
  return <ProtectedRoute portal="staff"><StaffLayout>
    {cohortId ? <ReportContent key={cohortId} cohortId={cohortId} /> : <div className={`${panelClass} p-10 text-center`}><BarChart3 className="mx-auto mb-3 size-8 text-muted-foreground" /><h1 className="text-xl font-semibold">Analytics & Reports</h1><p className="mt-2 text-muted-foreground">Select a cohort in the navigation to open its reports.</p></div>}
  </StaffLayout></ProtectedRoute>;
}
function ReportContent({ cohortId }: { cohortId: string }) {
  const client = useQueryClient();
  const [filters, setFilters] = useState<ReportFilters>({ cohortId });
  const [dates, setDates] = useState({ start: '', end: '' });
  const [tab, setTab] = useState('overview');
  const [tableKey, setTableKey] = useState('');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [page, setPage] = useState(1), [limit, setLimit] = useState(25);
  const [exporting, setExporting] = useState(false);
  const query = useProgrammeReport(filters);
  const report = query.data;
  const section = report?.sections.find(s => s.key === tab) || report?.sections[0];
  const selectedTable = section?.tables.find(t => t.key === tableKey) || section?.tables[0];
  const rows = useReportRows(filters, selectedTable?.key || '', deferredSearch, page, limit);
  const performance = useReportRows(filters, tab === 'overview' && section?.tables.some(t => t.key === 'performance') ? 'performance' : '', '', 1, 100);
  useEffect(() => { if (rows.data && !rows.isFetching) { const last = Math.max(1, Math.ceil(rows.data.total / limit)); if (page > last) setPage(last); } }, [rows.data, rows.isFetching, page, limit]);
  const setFilter = (key: keyof ReportFilters, value: string) => { setPage(1); setFilters(old => ({ ...old, [key]: value || undefined })); };
  const selectTab = (key: string) => { setTab(key); setTableKey(''); setSearch(''); setPage(1); };
  const selectTable = (key: string) => { setTableKey(key); setSearch(''); setPage(1); };
  const exportFile = async (format: 'csv' | 'pdf', table?: string) => {
    setExporting(true);
    try { await downloadReport(filters, format, table, table ? deferredSearch : undefined); }
    catch { toast.error('The report could not be downloaded. Please try again.'); }
    finally { setExporting(false); }
  };
  const refresh = async () => { await Promise.all([client.invalidateQueries({ queryKey: ['programme-reports'] }), client.invalidateQueries({ queryKey: ['programme-report-rows'] })]); };
  const applyDates = () => {
    if (dates.start && dates.end && dates.start > dates.end) return toast.error('Start date must not be after end date.');
    setPage(1); setFilters(old => ({ ...old, startDate: dates.start ? `${dates.start}T00:00:00.000Z` : undefined, endDate: dates.end ? `${dates.end}T23:59:59.999Z` : undefined }));
  };
  return <div className="space-y-6 pb-8">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div><div className="mb-2 flex items-center gap-2 text-sm font-medium text-muted-foreground"><BarChart3 className="size-4" /> Programme intelligence</div><h1 className="text-3xl font-semibold tracking-tight">Analytics & Reports</h1><p className="mt-2 text-sm text-muted-foreground">Progress, follow-up and evidence for {report?.cohort.name || 'your selected cohort'}.</p></div>
      <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={refresh} disabled={query.isFetching} aria-label="Refresh reports"><RefreshCw className={cn('size-4', query.isFetching && 'animate-spin')} /></Button><Button variant="outline" disabled={!report || exporting} onClick={() => exportFile('csv')}><ArrowDownToLine className="mr-2 size-4" /> Summary CSV</Button><Button disabled={!report || exporting} onClick={() => exportFile('pdf')}><FileText className="mr-2 size-4" /> Download PDF</Button></div>
    </header>
    <div className={`${panelClass} p-4`} aria-label="Report filters">
      <div className="mb-3 flex items-center justify-between gap-2"><span className="flex items-center gap-2 text-sm font-semibold"><SlidersHorizontal className="size-4" /> Report scope</span><button className="text-xs font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => { setFilters({ cohortId }); setDates({ start: '', end: '' }); setPage(1); }}>Reset filters</button></div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <Filter label="Country"><select aria-label="Country" className={selectClass} value={filters.country || ''} onChange={e => setFilter('country', e.target.value)}><option value="">All countries</option>{report?.options.countries.map(c => <option key={c}>{c}</option>)}</select></Filter>
        <Filter label="Sector / vertical"><select aria-label="Sector / vertical" className={selectClass} value={filters.verticalId || ''} onChange={e => setFilter('verticalId', e.target.value)}><option value="">All sectors</option>{report?.options.verticals.map(v => <option value={v.id} key={v.id}>{v.name}</option>)}</select></Filter>
        <Filter label="Current team stage"><select aria-label="Current team stage" className={selectClass} value={filters.programmeStage || ''} onChange={e => setFilter('programmeStage', e.target.value)}><option value="">All stages</option>{TEAM_PROGRAMME_STAGES.map(s => <option value={s.key} key={s.key}>{s.name}</option>)}</select></Filter>
        <Filter label="Activity from (UTC)"><input aria-label="Activity from (UTC)" type="date" className={selectClass} value={dates.start} onChange={e => setDates(old => ({ ...old, start: e.target.value }))} /></Filter>
        <Filter label="Activity to (UTC)"><input aria-label="Activity to (UTC)" type="date" className={selectClass} value={dates.end} onChange={e => setDates(old => ({ ...old, end: e.target.value }))} /></Filter>
        <div className="flex items-end"><Button variant="outline" className="w-full" onClick={applyDates}><Check className="mr-2 size-4" /> Apply dates</Button></div>
      </div>
      {filters.group && <p className="mt-3 text-xs font-medium">Participant import group: {filters.group} <button className="ml-2 underline underline-offset-2" onClick={() => setFilter('group', '')}>Clear group</button></p>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"><p>Dates apply to activity flows. Headcounts and current stages remain today’s snapshot.</p><p aria-live="polite">{report ? `Snapshot ${utc(report.generatedAt)} · updates every minute` : 'Loading snapshot…'}</p></div>
    </div>
    {query.isError ? <ErrorPanel message="Reports could not be loaded. No totals are shown because the data is unavailable." retry={() => query.refetch()} /> : !report || !section ? <div className={`${panelClass} flex items-center justify-center gap-3 p-16`} role="status"><Loader2 className="size-5 animate-spin" /> Preparing your programme report…</div> : <>
      <nav className="flex gap-1 overflow-x-auto rounded-2xl border border-border bg-muted/30 p-1.5" aria-label="Report areas">{report.sections.map(s => <button key={s.key} onClick={() => selectTab(s.key)} aria-current={tab === s.key ? 'page' : undefined} className={cn('shrink-0 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors motion-reduce:transition-none', tab === s.key ? 'bg-background text-foreground shadow-sm ring-1 ring-border' : 'text-muted-foreground hover:bg-background/70 hover:text-foreground')}>{s.title}</button>)}</nav>
      <div><h2 className="text-xl font-semibold">{section.title}</h2><p className="mt-1 max-w-4xl text-sm leading-relaxed text-muted-foreground">{section.description}</p></div>
      {['participants', 'formation', 'engagement'].includes(tab) && <div className="flex flex-wrap items-center gap-3"><label htmlFor="report-group" className="text-sm font-medium">Participant import group</label><select id="report-group" className={`${selectClass} max-w-xs`} value={filters.group || ''} onChange={e => setFilter('group', e.target.value)}><option value="">All import groups</option>{report.options.groups.map(g => <option key={g}>{g}</option>)}</select><span className="text-xs text-muted-foreground">Applies only to participant reports.</span></div>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{section.metrics.map(m => <article key={m.key} className={`${panelClass} p-5`}><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-medium text-muted-foreground">{m.label}</h3><span title={m.description} tabIndex={0} aria-label={m.description}><CircleHelp className="size-4 text-muted-foreground" /></span></div><p className={cn('mt-3 text-3xl font-semibold tabular-nums tracking-tight', ['pass', 'certified', 'onboarded'].includes(m.key) && 'text-emerald-600 dark:text-emerald-400')}>{formatMetric(m)}</p><p className="mt-2 text-xs leading-relaxed text-muted-foreground">{m.description}</p></article>)}</div>
      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">{section.charts.map(c => <Breakdown key={c.title} title={c.title} points={c.points} />)}</div>
      {tab === 'overview' && section.tables.some(t => t.key === 'performance') && <section className={`${panelClass} overflow-hidden p-5`} aria-label="Performance heatmap">
        <h2 className="text-sm font-semibold">Published performance by country & sector</h2><p className="mt-1 text-xs text-muted-foreground">Competition country and assigned brief vertical. Each cell shows mean published score and team count; a blank score means no published result.</p>
        {performance.isError ? <p role="alert" className="mt-4 text-sm">The performance breakdown could not be loaded.</p> : <PerformanceHeatmap rows={performance.data?.rows || []} loading={performance.isLoading} />}
      </section>}
      <section className={`${panelClass} overflow-hidden`} aria-label="Detailed report">
        <div className="border-b border-border p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Explore & export</h2><p className="mt-1 text-xs text-muted-foreground">Open records for follow-up or download every matching row.</p></div><Button variant="outline" disabled={exporting || !selectedTable} onClick={() => exportFile('csv', selectedTable?.key)}><ArrowDownToLine className="mr-2 size-4" /> Export filtered CSV</Button></div>
          <div className="mt-4 flex flex-wrap gap-2">{section.tables.map(t => <button key={t.key} onClick={() => selectTable(t.key)} className={cn('rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors', selectedTable?.key === t.key ? 'border-foreground bg-foreground text-background' : 'border-border text-muted-foreground hover:text-foreground')}>{t.title} <span className="ml-1 tabular-nums opacity-70">{t.total.toLocaleString()}</span></button>)}</div>
          {selectedTable && <><p className="mt-3 text-xs leading-relaxed text-muted-foreground">{selectedTable.description}</p><div className="relative mt-4 max-w-md"><Search className="absolute left-3 top-3 size-4 text-muted-foreground" /><input aria-label="Search report records" className={`${selectClass} pl-9`} placeholder="Search names, email, reason or stage…" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></div></>}
        </div>
        {rows.isError ? <ErrorPanel message="The detailed records could not be loaded." retry={() => rows.refetch()} /> : rows.isLoading || !rows.data ? <div role="status" className="p-10 text-center text-sm text-muted-foreground">Loading records…</div> : <>
          <div className="max-h-[600px] overflow-auto"><table className="w-full text-left text-sm"><thead className="sticky top-0 z-10 bg-muted"><tr>{rows.data.table.columns.map(c => <th key={c.key} className="whitespace-nowrap px-4 py-3 text-xs font-semibold text-muted-foreground">{c.label}</th>)}</tr></thead><tbody className="divide-y divide-border">{rows.data.rows.map((r, i) => <tr key={`${r.id}:${i}`} className="hover:bg-muted/30">{rows.data!.table.columns.map(c => <td key={c.key} className="max-w-[340px] px-4 py-3 align-top"><Cell row={r} name={c.key} /></td>)}</tr>)}</tbody></table>{!rows.data.total && <div className="p-12 text-center"><Check className="mx-auto mb-3 size-6 text-muted-foreground" /><p className="text-sm font-medium">No matching records</p><p className="mt-1 text-xs text-muted-foreground">Try a different report, search or scope.</p></div>}</div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4"><p className="text-xs text-muted-foreground" aria-live="polite">{rows.data.total ? `${(page - 1) * limit + 1}–${Math.min(page * limit, rows.data.total)}` : '0'} of {rows.data.total.toLocaleString()} records · {utc(rows.data.generatedAt)}</p><div className="flex items-center gap-2"><label className="sr-only" htmlFor="report-page-size">Records per page</label><select id="report-page-size" className={`${selectClass} w-20`} value={limit} onChange={e => { setLimit(Number(e.target.value)); setPage(1); }}>{[25, 50, 100].map(n => <option key={n}>{n}</option>)}</select><Button size="icon" variant="outline" aria-label="Previous page" disabled={page === 1 || rows.isFetching} onClick={() => setPage(p => p - 1)}><ChevronLeft className="size-4" /></Button><span className="text-xs tabular-nums">{page} / {Math.max(1, Math.ceil(rows.data.total / limit))}</span><Button size="icon" variant="outline" aria-label="Next page" disabled={page * limit >= rows.data.total || rows.isFetching} onClick={() => setPage(p => p + 1)}><ChevronRight className="size-4" /></Button></div></div>
        </>}
      </section>
      <details className={`${panelClass} p-5`}><summary className="cursor-pointer text-sm font-semibold">Metric definitions & data coverage</summary><div className="mt-5 grid gap-5 md:grid-cols-2">{report.definitions.map(d => <div key={d.title}><h3 className="text-sm font-semibold">{d.title}</h3><p className="mt-1 text-xs leading-relaxed text-muted-foreground">{d.description}</p></div>)}</div><ul className="mt-5 list-disc space-y-2 border-t border-border pb-1 pl-5 pt-4 text-xs leading-relaxed text-muted-foreground">{report.coverage.map(note => <li key={note}>{note}</li>)}</ul></details>
    </>}
  </div>;
}
function Filter({ label, children }: { label: string; children: React.ReactNode }) { return <div><p className="mb-1.5 text-xs font-medium text-muted-foreground">{label}</p>{children}</div>; }
function Breakdown({ title, points }: { title: string; points: ReportPoint[] }) {
  const [expanded, setExpanded] = useState(false);
  const max = Math.max(1, ...points.map(p => p.value));
  return <article className={`${panelClass} p-5`}><h3 className="text-sm font-semibold">{title}</h3>{points.length ? <><ol className="mt-4 max-h-80 space-y-3 overflow-y-auto pr-1">{points.slice(0, expanded ? undefined : 7).map(p => <li key={p.label}><div className="mb-1.5 flex items-start justify-between gap-3 text-xs"><span className="leading-relaxed text-muted-foreground">{p.label}</span><span className="shrink-0 font-semibold tabular-nums">{p.value.toLocaleString('en-US', { maximumFractionDigits: 4 })}</span></div><div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-emerald-500/80" style={{ width: `${p.value / max * 100}%` }} /></div></li>)}</ol>{points.length > 7 && <button onClick={() => setExpanded(v => !v)} className="mt-4 text-xs font-semibold underline underline-offset-4">{expanded ? 'Show less' : `Show all ${points.length} categories`}</button>}</> : <p className="py-8 text-center text-xs text-muted-foreground">No recorded data for this scope.</p>}</article>;
}
function Cell({ row, name }: { row: ReportRow; name: string }) {
  const value = row[name];
  const text = value == null || value === '' ? '—' : typeof value === 'boolean' ? value ? 'Yes' : 'No' : typeof value === 'number' ? value.toLocaleString('en-US', { maximumFractionDigits: name === 'cost' ? 6 : 2 }) : String(value);
  const href = name === 'name' ? row.href : row[`${name}Href`];
  return typeof href === 'string' && href.startsWith('/staff/') && text !== '—' ? <Link className="inline-flex items-center gap-1 font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground" href={href}>{text}<ArrowRight className="size-3 shrink-0 text-muted-foreground" /></Link> : <span className={cn('break-words leading-relaxed', text === '—' && 'text-muted-foreground')} title={text === '—' ? 'Not recorded / not applicable' : undefined}>{text}</span>;
}
function ErrorPanel({ message, retry }: { message: string; retry: () => void }) { return <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-8 text-center" role="alert"><p className="text-sm font-medium">{message}</p><Button className="mt-4" variant="outline" onClick={retry}>Try again</Button></div>; }
function utc(value: string) { return `${value.replace('T', ' ').slice(0, 19)} UTC`; }

function PerformanceHeatmap({ rows, loading }: { rows: ReportRow[]; loading: boolean }) {
  const countries = [...new Set(rows.map(r => String(r.country)))].sort();
  const sectors = [...new Set(rows.map(r => String(r.vertical)))].sort();
  if (loading) return <p role="status" className="py-8 text-center text-xs text-muted-foreground">Loading performance…</p>;
  if (!rows.length) return <p className="py-8 text-center text-xs text-muted-foreground">No teams in this scope.</p>;
  return <div className="mt-4 overflow-x-auto"><table className="w-full border-separate border-spacing-1 text-left text-xs"><thead><tr><th className="px-2 py-2 font-medium text-muted-foreground">Sector</th>{countries.map(c => <th key={c} className="px-2 py-2 text-center font-medium text-muted-foreground">{c}</th>)}</tr></thead><tbody>{sectors.map(sector => <tr key={sector}><th className="max-w-[200px] px-2 py-3 font-medium">{sector}</th>{countries.map(c => {
    const cell = rows.find(r => r.vertical === sector && r.country === c), value = cell?.average;
    return <td key={c} className="min-w-24 rounded-lg p-3 text-center" style={{ backgroundColor: typeof value === 'number' ? `rgba(16, 185, 129, ${0.08 + value / 100 * 0.3})` : 'hsl(var(--muted) / 0.45)' }}><div className="font-semibold tabular-nums">{typeof value === 'number' ? `${value.toFixed(1)}%` : '—'}</div><div className="mt-1 text-[10px] text-muted-foreground">{cell?.teams ?? 0} teams</div></td>;
  })}</tr>)}</tbody></table></div>;
}
