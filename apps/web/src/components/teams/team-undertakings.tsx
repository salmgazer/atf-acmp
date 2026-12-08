"use client";
import Link from "next/link";
import { useTeamUndertakings } from "@/lib/api/hooks/use-brief-undertaking";
import { Button } from "@/components/ui/button";

const utc = (date: string) => new Date(date).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
export function TeamUndertakings({ teamId }: { teamId: string }) {
  const query = useTeamUndertakings(teamId);
  if (query.isLoading) return <div className="rounded-xl border p-5 text-sm text-muted-foreground">Loading undertaking acceptances…</div>;
  if (query.isError) return <div role="alert" className="rounded-xl border p-5">Unable to load undertaking acceptances. <Button variant="outline" size="sm" onClick={() => query.refetch()}>Retry</Button></div>;
  if (!query.data?.briefId) return null;
  const data = query.data;
  const previous = data.history.filter(row => row.assignmentId !== data.assignmentId || row.documentVersion !== data.documentVersion);
  return <section className="space-y-4 rounded-xl border bg-card p-5" aria-label="Brief undertaking acceptances">
    <div><h2 className="font-semibold">Brief undertaking acceptances</h2><p className="text-sm text-muted-foreground">{data.briefTitle} · {data.members.filter(member => member.acceptedAt).length} of {data.members.length} members accepted. Each member continues after their own acceptance.</p></div>
    <ul className="divide-y">{data.members.map(member => <li key={member.participantId} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"><Link href={`/staff/participants/${member.participantId}`} className="font-medium text-primary hover:underline">{member.name}</Link><div>{member.acceptedAt ? <><span className="text-emerald-600 dark:text-emerald-400">Accepted</span> · <time dateTime={member.acceptedAt}>{utc(member.acceptedAt)}</time></> : <span className="text-amber-600 dark:text-amber-400">Pending acceptance</span>}</div></li>)}</ul>
    {previous.length > 0 && <details><summary className="cursor-pointer text-sm">Previous acceptances ({previous.length})</summary><ul className="mt-3 space-y-3 text-sm">{previous.map(row => <li key={row.id}><Link href={`/staff/participants/${row.participantId}`} className="text-primary hover:underline">{row.participantName}</Link> · {row.briefTitle}<br /><time dateTime={row.acceptedAt}>{utc(row.acceptedAt)}</time> · Document {row.documentVersion}</li>)}</ul></details>}
  </section>;
}
