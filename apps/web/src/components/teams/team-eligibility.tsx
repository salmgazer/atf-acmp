"use client";

import { useState } from "react";
import Link from "next/link";
import { formatUtcDeadline } from "@/lib/utc-deadline";
import { useTeamEligibility, useTeamRegistrationAction, type Team } from "@/lib/api/hooks/use-teams";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

export function TeamEligibility({ team, canManage }: { team: Team; canManage: boolean }) {
  const { data: report, isLoading, isError, refetch } = useTeamEligibility(team.id);
  const action = useTeamRegistrationAction();
  const [country, setCountry] = useState(team.competitionCountry || "");
  if (isLoading) return <div className="rounded-xl border p-5 text-sm">Checking team eligibility…</div>;
  if (isError || !report?.registrationIssues) return <div className="rounded-xl border p-5 text-sm"><p>Could not check team eligibility.</p><Button variant="outline" onClick={() => refetch()}>Retry eligibility check</Button></div>;

  const competitionCountry = country || team.competitionCountry || "";
  const automatic = report.buildActivation?.mode === "automatic";
  const started = report.buildActivation?.started ?? !!team.challengeStartedAt;
  // Country selection itself is reviewed by the server when registering.
  const otherRegistrationIssues = report.registrationIssues.filter(issue => issue.code !== "competition_country" && !(issue.code === "problem_country" && !team.competitionCountry));
  const issues = team.registeredAt ? report.challengeIssues : report.registrationIssues;
  const messages = [...new Set([...issues.map(issue => issue.message), ...(automatic && team.registeredAt ? report.buildActivation?.blockers || [] : [])])];
  const status = !team.registeredAt ? "Draft · registration required"
    : automatic ? started && report.buildActivation?.ready ? "Build phase unlocked"
      : started ? "Build access paused · review required checks"
        : report.buildActivation?.ready ? "Ready · activation is automatic" : "Registered · follow your programme stages"
      : started && report.canStartChallenge ? "Challenge started" : "Registered · awaiting challenge eligibility";

  return (
    <section className="space-y-4 rounded-xl border bg-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Team eligibility</h2><span className="text-sm font-medium">{status}</span></div>
      <p className="text-sm text-muted-foreground">Teams register with 3–5 confirmed members, their saved builder requirement and a non-computing study background. Every member must complete all 40 lessons and hold their learning certificate before building can start.</p>
      {automatic && <p className="text-sm text-muted-foreground">The build phase unlocks automatically after your team completes the required programme stages and eligibility checks. Follow your programme roadmap to continue.</p>}
      <div className="flex flex-wrap gap-4 text-sm"><span>{report.teamSize} confirmed members</span><span>{report.builderCount} builders counted</span><span>{report.nonComputingCount} non-computing backgrounds</span><span>{report.femaleCount} female members</span><span>{report.institutionCount} institutions</span></div>
      <p className="text-sm">Builder minimum: {report.builderMinimum ?? 1} · {({ confirmed: "Confirmed builders only", recorded: "Includes recorded builders awaiting confirmation", potential: "Includes potential builders" } as Record<string, string>)[report.builderEligibility || "recorded"]}{report.builderCoverage && ` · ${report.builderCoverage.confirmed} confirmed, ${report.builderCoverage.awaiting} awaiting confirmation, ${report.builderCoverage.potential} potential`}</p>
      {team.builderPolicy?.exceptionGranted && <p className="rounded-lg border p-3 text-sm">Staff builder exception: {team.builderPolicy.reason}</p>}
      <p className="text-xs text-muted-foreground">{report.timingMode === "rolling" ? <>Team formation: {report.formationOpen ? "open" : "closed"} · {report.certificateDeadline ? `Your team’s learning deadline: ${formatUtcDeadline(report.certificateDeadline)}` : "See your programme stages for the learning countdown"}</> : <>Join/register by {formatUtcDeadline(report.joinDeadline)} · Learning certification by {formatUtcDeadline(report.certificateDeadline)} (from cohort stages)</>}</p>
      {canManage && !team.registeredAt && <div className="space-y-2"><Label htmlFor="competition-country">Competition country</Label><select id="competition-country" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={competitionCountry} onChange={event => setCountry(event.target.value)} disabled={action.isPending}><option value="">Choose a member&apos;s country</option>{report.competitionCountries.map(value => <option key={value} value={value}>{value}</option>)}</select></div>}
      {team.competitionCountry && <p className="text-sm">Competing in {team.competitionCountry}</p>}
      {messages.length > 0 && <div><p className="mb-2 text-sm font-medium">Required checks</p><ul className="space-y-1 text-sm text-destructive">{messages.map(message => <li key={message}>☐ {message}</li>)}</ul></div>}
      {report.guidance.length > 0 && <div><p className="mb-2 text-sm font-medium">Team mix and role guidance</p><ul className="space-y-1 text-sm text-muted-foreground">{report.guidance.map(message => <li key={message}>{message}</li>)}</ul></div>}
      <div className="flex flex-wrap gap-3">
        {canManage && !team.registeredAt && <Button participantWrite disabled={action.isPending || !competitionCountry || otherRegistrationIssues.length > 0} onClick={() => action.mutate({ id: team.id, action: "register", competitionCountry })}>Register team</Button>}
        {canManage && !automatic && team.registeredAt && !started && <Button participantWrite disabled={action.isPending || !report.canStartChallenge} onClick={() => action.mutate({ id: team.id, action: "start-challenge" })}>Start challenge</Button>}
        {automatic && <Button asChild variant="outline"><Link href="/participant/submissions">View programme stages</Link></Button>}
      </div>
    </section>
  );
}
