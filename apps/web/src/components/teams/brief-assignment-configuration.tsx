"use client";

import { useEffect, useState } from "react";
import type { MatchingConfig } from "@/lib/api/hooks/use-matching";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";

export const DEFAULT_BRIEF_ASSIGNMENT_CONFIG: MatchingConfig = {
  firstChoiceWeight: 1, secondChoiceWeight: 0.8, thirdChoiceWeight: 0.6, fourthChoiceWeight: 0.4, fifthChoiceWeight: 0.2,
  verticalWeight: 0.5, skillOverlapWeight: 0.3, interestOverlapWeight: 0.15,
  balanceDistribution: true, allowUnrankedAssignments: true, requireSectorMatch: false, minimumMatchScore: 0, teamSelection: "all",
};
const presets = [
  { id: "balanced", label: "Balanced fit", description: "Use rankings, sectors, skills and interests, with unranked alternatives allowed.", config: DEFAULT_BRIEF_ASSIGNMENT_CONFIG },
  { id: "rankings", label: "Ranked briefs only", description: "Assign only briefs the team has ranked. Teams without suitable rankings stay unassigned.", config: { ...DEFAULT_BRIEF_ASSIGNMENT_CONFIG, allowUnrankedAssignments: false } },
  { id: "interests", label: "Sector and interests first", description: "Give stronger weight to the team's sectors and interests while retaining ranking preferences.", config: { ...DEFAULT_BRIEF_ASSIGNMENT_CONFIG, firstChoiceWeight: 0.5, secondChoiceWeight: 0.4, thirdChoiceWeight: 0.3, fourthChoiceWeight: 0.2, fifthChoiceWeight: 0.1, verticalWeight: 1, interestOverlapWeight: 1 } },
  { id: "sector", label: "Require sector alignment", description: "Leave a team unassigned if no brief matches its sector or programme vertical preferences.", config: { ...DEFAULT_BRIEF_ASSIGNMENT_CONFIG, requireSectorMatch: true } },
];
export function sameBriefAssignmentConfig(left: MatchingConfig, right: MatchingConfig) {
  return [...Object.keys(DEFAULT_BRIEF_ASSIGNMENT_CONFIG), "maxTeamsPerBrief"].every(key => left[key as keyof MatchingConfig] === right[key as keyof MatchingConfig]);
}

export function BriefAssignmentConfiguration({ open, onOpenChange, config, onSave }: { open: boolean; onOpenChange: (open: boolean) => void; config: MatchingConfig; onSave: (config: MatchingConfig) => void }) {
  const [draft, setDraft] = useState(config);
  useEffect(() => { if (open) setDraft({ ...DEFAULT_BRIEF_ASSIGNMENT_CONFIG, ...config }); }, [open, config]);
  const selected = presets.find(preset => sameBriefAssignmentConfig(preset.config, draft));
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
    <DialogHeader><DialogTitle>Brief assignment settings</DialogTitle><DialogDescription>Choose how to find suitable briefs. Run a preview to review the results before assigning anything.</DialogDescription></DialogHeader>
    <div className="space-y-5 py-2">
      <div className="space-y-2"><Label htmlFor="assignment-preset">Assignment approach</Label>
        <select id="assignment-preset" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={selected?.id || "custom"} onChange={event => { const preset = presets.find(item => item.id === event.target.value); if (preset) setDraft({ ...preset.config }); }}>
          {!selected && <option value="custom">Custom settings</option>}{presets.map(preset => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
        </select><p className="text-sm text-muted-foreground">{selected?.description || "Your customized weights and allocation rules."}</p>
      </div>
      <div className="space-y-2"><Label htmlFor="assignment-team-scope">Teams to consider</Label><select id="assignment-team-scope" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={draft.teamSelection} onChange={event => setDraft(value => ({ ...value, teamSelection: event.target.value as MatchingConfig["teamSelection"] }))}>
        <option value="all">All eligible teams without a brief</option><option value="ranked">Only teams with current brief rankings</option><option value="unranked">Only teams without current brief rankings</option>
      </select></div>
      {([
        ["allowUnrankedAssignments", "Allow unranked briefs", "Use a suitable unranked brief when needed. Turn this off to assign ranked choices only."],
        ["requireSectorMatch", "Require sector alignment", "A first-choice sector, backup sector or programme vertical must match the brief."],
        ["balanceDistribution", "Balance briefs and sectors", "Favour briefs and sectors with fewer assignments when suitability is equal. Country, ranking, fit and capacity rules still apply."],
      ] as const).map(([key, title, description]) => <div key={key} className="flex items-center justify-between gap-4"><div><Label htmlFor={key}>{title}</Label><p className="text-xs text-muted-foreground">{description}</p></div><Switch id={key} checked={draft[key]} onCheckedChange={checked => setDraft(value => ({ ...value, [key]: checked }))} /></div>)}
      <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="assignment-minimum-fit">Minimum fit score (0–100)</Label><Input id="assignment-minimum-fit" type="number" min={0} max={100} step={1} value={draft.minimumMatchScore ?? 0} onChange={event => setDraft(value => ({ ...value, minimumMatchScore: Math.max(0, Math.min(100, Math.trunc(Number(event.target.value)))) }))} /><p className="text-xs text-muted-foreground">Teams below this score remain unassigned. Zero allows any otherwise eligible match.</p></div>
        <div className="space-y-2"><Label htmlFor="assignment-capacity-ceiling">Optional teams-per-brief ceiling</Label><Input id="assignment-capacity-ceiling" type="number" min={1} max={10000} step={1} placeholder="Use each brief's capacity" value={draft.maxTeamsPerBrief ?? ""} onChange={event => setDraft(value => ({ ...value, maxTeamsPerBrief: event.target.value === "" ? undefined : Math.max(1, Math.min(10000, Math.trunc(Number(event.target.value)))) }))} /><p className="text-xs text-muted-foreground">Can reduce capacity for this run; cannot increase a brief&apos;s configured maximum.</p></div></div>
      <details className="rounded-lg border p-3"><summary className="cursor-pointer text-sm font-medium">Adjust ranking and fit weights</summary><div className="mt-4 space-y-4">
        {([['firstChoiceWeight', 'First choice'], ['secondChoiceWeight', 'Second choice'], ['thirdChoiceWeight', 'Third choice'], ['fourthChoiceWeight', 'Fourth choice'], ['fifthChoiceWeight', 'Fifth choice'], ['verticalWeight', 'Sector alignment'], ['skillOverlapWeight', 'Skill alignment'], ['interestOverlapWeight', 'Interest alignment']] as const).map(([key, title]) => <div key={key} className="flex items-center justify-between gap-3"><Label className="text-sm">{title}</Label><div className="flex w-48 items-center gap-3"><Slider aria-label={`${title} weight`} value={[draft[key] ?? 0]} onValueChange={([weight]) => setDraft(value => ({ ...value, [key]: weight }))} min={0} max={1} step={0.05} /><span className="w-10 text-right text-sm tabular-nums">{draft[key] ?? 0}</span></div></div>)}
      </div></details>
      <p className="rounded-lg bg-muted p-3 text-sm">A confirmed builder is not required for brief assignment. Team countries, existing assignments, teams creating their own brief and brief capacity are always respected.</p>
    </div>
    <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={() => { onSave(draft); onOpenChange(false); }}>Use these settings</Button></DialogFooter>
  </DialogContent></Dialog>;
}
