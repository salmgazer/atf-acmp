"use client";
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCohort } from "@/lib/api/hooks/use-cohorts";
import { Stage } from "@/lib/api/hooks/use-stages";
import { api } from "@/lib/api/client";
import { useStaffPermission } from "@/components/auth/staff-only";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

export function StageTimingSettings({ cohortId, stages }: { cohortId: string; stages: Stage[] }) {
  const { data: cohort } = useCohort(cohortId);
  const canManage = useStaffPermission("manage"), cache = useQueryClient();
  const [mode, setMode] = useState<"fixed" | "rolling">("fixed");
  const [open, setOpen] = useState(true);
  const [days, setDays] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  useEffect(() => { setDirty(false); }, [cohortId]);
  useEffect(() => {
    if (cohort && !dirty) {
      setMode(cohort.stageTimingMode || "fixed");
      setOpen(cohort.formationOpen !== false);
      setDays(Object.fromEntries(stages.map(stage => [stage.id, stage.allowedDays ? String(stage.allowedDays) : ""])));
    }
  }, [cohort, stages, dirty]);
  const actionStages = stages.filter(stage => stage.workflowKey && !["team", "evaluation"].includes(stage.workflowKey)).sort((a, b) => a.number - b.number);
  const save = useMutation({
    mutationFn: () => api.patch(`/cohorts/${cohortId}/timing`, {
      timingMode: mode, formationOpen: open,
      stages: actionStages.filter(stage => days[stage.id]).map(stage => ({ stageId: stage.id, allowedDays: Number(days[stage.id]) })),
    }),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ["cohorts"] });
      await cache.invalidateQueries({ queryKey: ["stages"] });
      setDirty(false);
      toast.success("Stage timing saved");
    },
    onError: (error: Error) => toast.error(error.message),
  });
  if (!cohort) return <p>Loading timing settings…</p>;
  const invalidDays = actionStages.some(stage => !Number.isInteger(Number(days[stage.id])) || Number(days[stage.id]) < 1 || Number(days[stage.id]) > 3650);
  return <section className="space-y-4 rounded-xl border bg-card p-5">
    <h2 className="text-lg font-semibold">Stage timing</h2>
    <fieldset disabled={!canManage || save.isPending} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="stage-timing-mode">Deadline model</Label>
          <select id="stage-timing-mode" className="h-11 w-full rounded-md border bg-background px-3" value={mode} onChange={event => { setDirty(true); setMode(event.target.value as typeof mode); }}>
            <option value="fixed">Existing cohort dates</option>
            <option value="rolling">Days after the previous step</option>
          </select>
        </div>
        {mode === "rolling" && <div className="space-y-2">
          <Label htmlFor="formation-open">Team formation</Label>
          <select id="formation-open" className="h-11 w-full rounded-md border bg-background px-3" value={open ? "open" : "closed"} onChange={event => { setDirty(true); setOpen(event.target.value === "open"); }}>
            <option value="open">Open</option><option value="closed">Closed</option>
          </select>
        </div>}
      </div>
      {mode === "rolling" ? <>
        <p className="text-sm text-muted-foreground">Each team gets its own countdown after completing the previous step. Existing teams receive a fresh allowance for their current unfinished step when rolling timing is first enabled. Days are consecutive 24-hour periods.</p>
        {actionStages.map(stage => {
          const previous = stages.find(item => item.id === stage.previousStageId) || stages.find(item => item.number === stage.number - 1);
          return <div key={stage.id} className="grid items-end gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_160px]">
            <div><p className="font-medium">{stage.number}. {stage.name}</p><p className="text-sm text-muted-foreground">Starts after {previous?.name || "the previous step"} is completed</p></div>
            <div><Label htmlFor={`allowance-${stage.id}`}>Allowed days</Label><Input id={`allowance-${stage.id}`} type="number" min={1} max={3650} required value={days[stage.id] || ""} onChange={event => { setDirty(true); setDays(old => ({ ...old, [stage.id]: event.target.value })); }} /></div>
          </div>;
        })}
        <p className="text-sm text-muted-foreground">Evaluation passes automatically after the proposal and warmup requirements are met. Changes to day allowances apply to clocks that have not started; existing team deadlines remain recorded.</p>
      </> : <p className="text-sm text-muted-foreground">Existing stage dates remain in effect until rolling timing is enabled. Team joining uses Step 1; learning certification uses Step 3.</p>}
      {dirty && <p className="text-sm text-muted-foreground">You have unsaved timing changes.</p>}
      {canManage && <Button disabled={save.isPending || mode === "rolling" && invalidDays} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save timing settings"}</Button>}
    </fieldset>
  </section>;
}
