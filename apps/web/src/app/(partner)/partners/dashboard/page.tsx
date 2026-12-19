"use client";

import Link from "next/link";
import { ArrowRight, Building2, CheckCircle2, Clock3, FileText, Megaphone, MessageSquareWarning, Plus, Users } from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { PartnerLayout } from "@/components/layouts";
import { PartnerBriefStatus } from "@/components/partners/brief-status";
import { Button } from "@/components/ui/button";
import { PortalPageState } from "@/components/ui/portal-page";
import { useBriefs } from "@/lib/api/hooks/use-briefs";
import { useCurrentPartner } from "@/lib/api/hooks/use-organizations";
import { useTeams } from "@/lib/api/hooks/use-teams";

function DashboardContent() {
  const organization = useCurrentPartner();
  const partner = organization.data;
  const organizationId = partner?.id ?? "";
  const recent = useBriefs({ organizationId, limit: 5, sortBy: "updatedAt", sortOrder: "desc" });
  const approved = useBriefs({ organizationId, status: "approved", limit: 1 });
  const pending = useBriefs({ organizationId, pendingReview: true, limit: 1 });
  const revisions = useBriefs({ organizationId, status: "revision_requested", limit: 1 });
  const teams = useTeams({ organizationId, limit: 1 }, Boolean(organizationId));

  if (organization.isPending) return <PortalPageState loading title="Loading your partner dashboard…" />;
  if (organization.isError || !partner) {
    return <PortalPageState title="Couldn’t load your partner account" retry={() => void organization.refetch()} />;
  }

  const revision = revisions.data?.data[0];
  const canCreate = Boolean(partner.cohort && partner.canManage);
  const metrics = [
    { label: "Briefs", value: recent.data?.total, icon: FileText, href: "/partners/briefs" },
    { label: "Approved briefs", value: approved.data?.total, icon: CheckCircle2, href: "/partners/briefs?status=approved" },
    { label: "Pending review", value: pending.data?.total, icon: Clock3, href: "/partners/briefs?status=pending" },
    { label: "Assigned teams", value: teams.data?.total, icon: Users, href: "/partners/teams" },
  ];

  return (
    <div className="space-y-5 sm:space-y-6">
      <header className="relative overflow-hidden rounded-3xl border border-primary/15 bg-linear-to-br from-primary/10 via-card to-card p-5 shadow-sm sm:p-8">
        <div className="relative flex flex-wrap items-end justify-between gap-5">
          <div className="min-w-0 space-y-2">
            {partner.cohort && <p className="text-sm font-semibold text-primary">{partner.cohort.name}</p>}
            <h1 className="text-2xl font-bold tracking-tight [overflow-wrap:anywhere] sm:text-4xl">{partner.name}</h1>
            <p className="text-sm leading-relaxed text-muted-foreground">Manage your challenge briefs and see who’s working on them.</p>
          </div>
          {canCreate && (
            <Button asChild><Link href="/partners/briefs/new"><Plus aria-hidden className="size-4" /> New Brief</Link></Button>
          )}
        </div>
      </header>

      {!partner.cohort && <PortalPageState icon={Building2} title="No cohort assigned" description="Contact the programme team to get your organization linked to a challenge cohort." />}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map(({ label, value, icon: Icon, href }) => (
          <Link key={label} href={href} className="group flex items-center gap-3 rounded-2xl border bg-card p-4 shadow-sm hover:border-primary/30 motion-safe:transition-colors sm:p-5">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Icon aria-hidden className="size-5" /></span>
            <div className="min-w-0">
              <p className="text-sm font-medium leading-tight text-muted-foreground">{label}</p>
              <p className="mt-1 text-2xl font-bold leading-none tabular-nums">{value ?? "—"}</p>
            </div>
            <ArrowRight aria-hidden className="ml-auto size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
          </Link>
        ))}
      </div>

      {revision && (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-amber-500/25 bg-amber-500/10 p-4 text-amber-900 dark:text-amber-200 sm:p-5">
          <div className="flex min-w-0 items-start gap-3">
            <MessageSquareWarning aria-hidden className="mt-0.5 size-5 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-bold">{revisions.data?.total} {revisions.data?.total === 1 ? "brief needs revisions" : "briefs need revisions"}</h2>
              <p className="mt-1 break-words text-sm">{revision.title}</p>
              {revision.reviewFeedback && <p className="mt-1 line-clamp-2 break-words text-sm">{revision.reviewFeedback}</p>}
            </div>
          </div>
          <Button asChild variant="outline" size="sm"><Link href="/partners/briefs?status=revision_requested">See feedback <ArrowRight aria-hidden className="size-4" /></Link></Button>
        </div>
      )}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section aria-labelledby="recent-briefs" className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5">
            <h2 id="recent-briefs" className="text-lg font-bold tracking-tight">Recent briefs</h2>
            <Button variant="ghost" size="sm" asChild><Link href="/partners/briefs">View all <ArrowRight aria-hidden className="size-4" /></Link></Button>
          </div>
          {recent.isPending ? (
            <p role="status" className="p-5 text-sm text-muted-foreground">Loading briefs…</p>
          ) : recent.isError ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 p-5 text-sm">Couldn’t load briefs. <Button size="sm" variant="outline" onClick={() => void recent.refetch()}>Try again</Button></div>
          ) : recent.data.data.length === 0 ? (
            <p className="p-5 text-sm text-muted-foreground">No briefs yet. {canCreate && "Create a brief to share a problem for teams to solve."}</p>
          ) : (
            <ul className="divide-y">
              {recent.data.data.map((brief) => (
                <li key={brief.id}>
                  <Link href={`/partners/briefs/${brief.id}`} className="group flex flex-wrap items-center justify-between gap-x-5 gap-y-2 px-4 py-4 hover:bg-muted/50 motion-safe:transition-colors sm:px-5">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-semibold group-hover:underline">{brief.title}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{[brief.vertical?.name, `${brief.teamsCount} of ${brief.maxTeams} teams assigned`].filter(Boolean).join(" · ")}</p>
                    </div>
                    <PartnerBriefStatus status={brief.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        <Link href="/partners/announcements" className="group flex items-start gap-3 rounded-2xl border bg-card p-5 shadow-sm hover:border-primary/30 motion-safe:transition-colors">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-foreground"><Megaphone aria-hidden className="size-5" /></span>
          <div className="min-w-0">
            <h2 className="font-bold group-hover:underline">Announcements</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">See updates from the programme team.</p>
          </div>
          <ArrowRight aria-hidden className="ml-auto mt-1 size-4 shrink-0 text-muted-foreground" />
        </Link>
      </div>
    </div>
  );
}

export default function PartnerDashboardPage() {
  return (
    <ProtectedRoute portal="partner">
      <PartnerLayout><DashboardContent /></PartnerLayout>
    </ProtectedRoute>
  );
}
