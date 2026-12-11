"use client";
import { useCohort } from "@/lib/api/hooks/use-cohorts";
import { useState } from "react";
import { Stage, useUpdateStage } from "@/lib/api/hooks/use-stages";
import { hasStaffPermission } from "@acmp/shared";
import { useAuthStore } from "@/lib/stores/auth-store";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatUtcDeadline } from "@/lib/utc-deadline";
export function FixedWorkflowStages({ stages }: { stages: Stage[] }) { const { data: cohort } = useCohort(stages[0]?.cohortId || ""); const rolling = cohort?.stageTimingMode === "rolling"; return <div className="space-y-4"><p className="text-sm text-muted-foreground">The six ATF steps have fixed purposes and order. Configure timing above and instructions below. Rolling stage windows start from each team’s completion of the preceding step.</p>{stages.filter(stage => stage.workflowKey).sort((a, b) => a.number - b.number).map(stage => <FixedStep key={stage.id} stage={stage} rolling={rolling} />)}{stages.some(stage => !stage.workflowKey) && <details className="rounded-xl border p-5"><summary>Historical stages — submissions preserved</summary><ul className="mt-3 space-y-2 text-sm">{stages.filter(stage => !stage.workflowKey).map(stage => <li key={stage.id}>{stage.name}: {formatUtcDeadline(stage.deadline)}; {stage.stats?.total || 0} submissions</li>)}</ul></details>}</div>; }
function FixedStep({ stage, rolling }: { stage: Stage; rolling: boolean }) {
  const [deadline, setDeadline] = useState(stage.deadline.slice(0, 16)), [start, setStart] = useState(stage.startDate?.slice(0, 16) || ""), [instructions, setInstructions] = useState(stage.instructions || "");
  const [minimum, setMinimum] = useState(stage.requirements.minimumConsultations ?? 3);
  const [exerciseUrl, setExerciseUrl] = useState(stage.requirements.exerciseUrl || "");
  const [proposalAiEnabled, setProposalAiEnabled] = useState(stage.requiresAiEvaluation);
  const [automaticProposalReview, setAutomaticProposalReview] = useState(!!stage.requirements.proposalAiAutoApproval);
  const update = useUpdateStage(), role = useAuthStore(state => state.user?.role), canManage = hasStaffPermission(role, "manage");
  return <section className="space-y-4 rounded-xl border bg-card p-5"><h2 className="font-semibold">{stage.number}. {stage.name}</h2><p className="text-sm text-muted-foreground">{stage.workflowKey === "evaluation" ? "Passes automatically after proposal submission and successful warmup deployment evaluation." : stage.workflowKey === "team" ? "Completed automatically by confirmed team membership." : stage.workflowKey === "problem" ? "Assigned partner brief or approved team brief." : stage.workflowKey === "proposal" ? "Structured proposal and all-member learning completion." : stage.workflowKey === "warmup" ? "Deploy a web app for the ATF exercise and submit it for AI evaluation." : "GitHub repository, MP4 demo, PowerPoint slides and supporting documents."}</p><fieldset disabled={!canManage || update.isPending} className="space-y-4">{!rolling && <div className="grid gap-4 sm:grid-cols-2"><div><Label htmlFor={`${stage.id}-start`}>Opens at (UTC)</Label><Input id={`${stage.id}-start`} type="datetime-local" value={start} onChange={event => setStart(event.target.value)} /></div><div><Label htmlFor={`${stage.id}-deadline`}>Deadline (UTC)</Label><Input id={`${stage.id}-deadline`} type="datetime-local" value={deadline} onChange={event => setDeadline(event.target.value)} /></div></div>}{stage.workflowKey === "problem" && <div><Label htmlFor={`${stage.id}-consultations`}>Minimum people consulted for a team brief</Label><Input id={`${stage.id}-consultations`} type="number" min={0} max={100} value={minimum} onChange={event => setMinimum(Number(event.target.value))} /></div>}{stage.workflowKey === "warmup" && <div className="space-y-2"><Label htmlFor={`${stage.id}-exercise`}>ATF exercise URL (HTTPS)</Label><Input id={`${stage.id}-exercise`} type="url" placeholder="Add when ATF shares the exercise" value={exerciseUrl} onChange={e => setExerciseUrl(e.target.value)} /></div>}{stage.workflowKey === "proposal" && (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={proposalAiEnabled} onCheckedChange={checked => {
          setProposalAiEnabled(checked === true);
          if (checked !== true) setAutomaticProposalReview(false);
        }} />
        Evaluate new proposals with AI
      </label>
      {proposalAiEnabled && <>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={automaticProposalReview} onCheckedChange={checked => setAutomaticProposalReview(checked === true)} />
          Let AI approve proposals or request changes
        </label>
        {automaticProposalReview && <p className="text-sm text-muted-foreground">
          Teams need at least 3 out of 5 on every criterion and must meet programme eligibility rules.
        </p>}
      </>}
    </div>
  )}<Label htmlFor={`${stage.id}-instructions`}>Instructions</Label><Textarea id={`${stage.id}-instructions`} value={instructions} onChange={event => setInstructions(event.target.value)} />{canManage && <Button disabled={!rolling && (!deadline || (!!start && start > deadline))} onClick={async () => { try { await update.mutateAsync({ id: stage.id, data: { ...(!rolling ? { deadline: `${deadline}:00Z`, startDate: start ? `${start}:00Z` : null } : {}), instructions, ...(stage.workflowKey === "proposal" ? { requiresAiEvaluation: proposalAiEnabled, requirements: { proposalAiAutoApproval: automaticProposalReview } } : {}), ...(stage.workflowKey === "problem" ? { requirements: { minimumConsultations: minimum } } : stage.workflowKey === "warmup" ? { requirements: { exerciseUrl: exerciseUrl.trim() } } : {}) } }); } catch { /* Mutation displays the error. */ } }}>Save step {stage.number}</Button>}</fieldset></section>;
}
