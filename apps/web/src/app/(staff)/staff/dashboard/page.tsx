"use client";

import Link from "next/link";
import {
  ArrowRight, ArrowUpRight, BarChart3, ClipboardCheck, FileText, GraduationCap,
  Layers, UserRound, Users, type LucideIcon,
} from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { ActiveCohortCard, LineChart, BarChart } from "@/components/dashboard";
import { StaffLayout } from "@/components/layouts";
import { Button } from "@/components/ui/button";
import { PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import { useCohort, useCohorts, useCohortStatistics } from "@/lib/api/hooks/use-cohorts";
import { useTeamStatistics } from "@/lib/api/hooks/use-teams";
import { useBriefStatistics } from "@/lib/api/hooks/use-briefs";
import { useMentorStatistics } from "@/lib/api/hooks/use-mentors";
import { useHourlyActivity, useWeeklyActivity } from "@/lib/api/hooks/use-activity";
import { canAccessStaffPage } from "@/lib/auth/staff-permissions";
import { useStaffCohortStore } from "@/lib/stores/staff-cohort-store";
import { useAuthStore } from "@/lib/stores/auth-store";

const reviewLinks = [
  { href: "/staff/briefs", title: "Brief review", detail: "Review team and partner briefs", icon: FileText },
  { href: "/staff/submissions/review", title: "Submission review", detail: "Review proposals and submissions", icon: ClipboardCheck },
  { href: "/staff/teams", title: "Team management", detail: "Form teams and assign partner briefs", icon: Users },
];

function Metric({ title, value, icon: Icon, href }: { title: string; value?: number; icon: LucideIcon; href: string }) {
  return (
    <Link href={href} className="group min-w-0 rounded-2xl border bg-card p-4 shadow-sm motion-safe:transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
      <div className="flex items-start justify-between gap-2">
        <span className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary">
          <Icon aria-hidden className="size-4.5" />
        </span>
        <ArrowUpRight aria-hidden className="size-4 text-muted-foreground group-hover:text-primary" />
      </div>
      <p className="mt-3 text-sm font-semibold text-muted-foreground">{title}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums tracking-tight sm:text-3xl">{value?.toLocaleString() ?? "—"}</p>
    </Link>
  );
}

function Breakdown({ title, rows, error, loading, retry }: {
  title: string;
  rows: [string, number | undefined][];
  error: boolean;
  loading: boolean;
  retry: () => void;
}) {
  return (
    <section className="min-w-0 rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
      <h2 className="text-base font-bold tracking-tight">{title}</h2>
      {error ? (
        <div role="alert" className="mt-3 space-y-2 text-sm text-muted-foreground">
          <p>Could not load these totals.</p>
          <Button size="sm" variant="outline" onClick={retry}>Try again</Button>
        </div>
      ) : loading ? (
        <p role="status" className="mt-3 text-sm text-muted-foreground">Loading totals…</p>
      ) : (
        <dl className="mt-2 divide-y divide-border/70">
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-center justify-between gap-2 py-2 text-sm">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-semibold tabular-nums">{value?.toLocaleString() ?? "—"}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function CohortDashboard({ cohortId }: { cohortId: string }) {
  const role = useAuthStore((state) => state.user?.role);
  const cohort = useCohort(cohortId);
  const summary = useCohortStatistics(cohortId);
  const teams = useTeamStatistics(cohortId);
  const briefs = useBriefStatistics(cohortId);
  const mentors = useMentorStatistics(cohortId);
  const hourly = useHourlyActivity({ cohortId });
  const weekly = useWeeklyActivity({ cohortId });
  const teamStats = teams.data;
  const briefStats = briefs.data;
  const mentorStats = mentors.data;
  const links = reviewLinks.filter(({ href }) => canAccessStaffPage(role, href));

  return (
    <>
      <section aria-label="Cohort totals" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Metric icon={UserRound} title="Participants" value={summary.data?.participantCount} href="/staff/participants" />
        <Metric icon={Users} title="Total teams" value={teamStats?.total ?? summary.data?.teamCount} href="/staff/teams" />
        <Metric icon={FileText} title="Briefs" value={briefStats?.total ?? summary.data?.briefCount} href="/staff/briefs" />
        <Metric icon={GraduationCap} title="Mentors" value={mentorStats?.total} href="/staff/mentors" />
      </section>
      {summary.isError && <p role="alert" className="text-sm text-muted-foreground">Cohort totals could not be loaded. <button className="font-semibold text-primary hover:underline" onClick={() => void summary.refetch()}>Try again</button></p>}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {cohort.isLoading ? <PortalPageState loading title="Loading cohort…" /> : cohort.data ? (
          <ActiveCohortCard cohort={cohort.data} statistics={summary.data} />
        ) : <PortalPageState icon={Layers} title="Cohort details unavailable" retry={() => void cohort.refetch()} />}
        {links.length > 0 && (
          <section className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
            <h2 className="mb-2 text-base font-bold tracking-tight">Review and manage</h2>
            {links.map(({ href, title, detail, icon: Icon }) => (
              <Link key={href} href={href} className="group flex items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring motion-safe:transition-colors">
                <Icon aria-hidden className="size-4.5 shrink-0 text-primary" />
                <span className="flex-1">
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="block text-xs leading-relaxed text-muted-foreground">{detail}</span>
                </span>
                <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
              </Link>
            ))}
          </section>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Breakdown title="Brief status" error={briefs.isError} loading={briefs.isLoading} retry={() => void briefs.refetch()} rows={[
          ["Draft", briefStats?.draft], ["Submitted", briefStats?.submitted], ["In review", briefStats?.inReview],
          ["Changes requested", briefStats?.revisionRequested], ["Approved", briefStats?.approved], ["Rejected", briefStats?.rejected],
        ]} />
        <Breakdown title="Team progress" error={teams.isError} loading={teams.isLoading} retry={() => void teams.refetch()} rows={[
          ["Forming", teamStats?.forming], ["Active", teamStats?.active], ["Submitted", teamStats?.submitted],
          ["Evaluated", teamStats?.evaluated], ["Disqualified", teamStats?.disqualified], ["With a brief", teamStats?.withBrief],
        ]} />
        <Breakdown title="Mentor capacity" error={mentors.isError} loading={mentors.isLoading} retry={() => void mentors.refetch()} rows={[
          ["Active mentors", mentorStats?.active], ["Teams assigned", mentorStats?.assignedTeams], ["Available slots", mentorStats?.availableSlots],
        ]} />
      </div>

      <section aria-labelledby="cohort-activity" className="space-y-3">
        <h2 id="cohort-activity" className="text-lg font-bold tracking-tight">Cohort activity</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          {hourly.data?.data?.length ? (
            <LineChart title="Activity Trend" description="Hourly requests over the past 24 hours"
              data={hourly.data.data.map(({ hour, count }) => ({ hour: String(hour).padStart(2, "0") + ":00", requests: count }))}
              dataKey="requests" xAxisKey="hour" color="#3b82f6" height={160} showDots={false} className="min-w-0" />
          ) : (
            <PortalPageState icon={BarChart3} title={hourly.isLoading ? "Loading hourly activity…" : "Activity Trend"}
              loading={hourly.isLoading} description={hourly.isError ? "Hourly activity is unavailable." : "No hourly activity to show."}
              retry={hourly.isError ? () => void hourly.refetch() : undefined} />
          )}
          {weekly.data?.data?.length ? (
            <BarChart title="Weekly Activity" description="Requests over the past seven days"
              data={weekly.data.data.map(({ dayName, count }) => ({ day: dayName.slice(0, 3), requests: count }))}
              dataKey="requests" xAxisKey="day" color="#22c55e" height={160} className="min-w-0" />
          ) : (
            <PortalPageState icon={BarChart3} title={weekly.isLoading ? "Loading weekly activity…" : "Weekly Activity"}
              loading={weekly.isLoading} description={weekly.isError ? "Weekly activity is unavailable." : "No weekly activity to show."}
              retry={weekly.isError ? () => void weekly.refetch() : undefined} />
          )}
        </div>
      </section>
    </>
  );
}

function DashboardContent() {
  const cohortId = useStaffCohortStore((state) => state.globalCohortId);
  const cohorts = useCohorts({ limit: 100 });

  return (
    <StaffLayout>
      <div className="space-y-5">
        <PortalPageHeader title="Dashboard" description="Cohort progress, review queues and mentor capacity."
          action={cohortId && <Button asChild variant="outline"><Link href="/staff/dashboard/analytics"><BarChart3 aria-hidden /> Analytics</Link></Button>} />
        {cohortId ? <CohortDashboard key={cohortId} cohortId={cohortId} /> : cohorts.isError ? (
          <PortalPageState title="Cohorts could not be loaded" retry={() => void cohorts.refetch()} />
        ) : cohorts.isLoading || cohorts.data?.data?.length ? (
          <PortalPageState loading title="Loading cohort dashboard…" />
        ) : (
          <PortalPageState icon={Layers} title="No cohorts available" description="Create a cohort to start tracking programme activity."
            action={<Button asChild variant="outline"><Link href="/staff/cohorts">Manage cohorts</Link></Button>} />
        )}
      </div>
    </StaffLayout>
  );
}

export default function StaffDashboardPage() {
  return <ProtectedRoute portal="staff"><DashboardContent /></ProtectedRoute>;
}
