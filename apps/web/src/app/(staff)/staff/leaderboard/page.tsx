"use client";
import { useState } from "react";
import { Trophy, Settings } from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { StaffOnly } from "@/components/auth/staff-only";
import { StaffLayout } from "@/components/layouts";
import { StageLeaderboard } from "@/components/leaderboard/stage-leaderboard";
import { useLeaderboardConfig, useUpdateLeaderboardConfig } from "@/lib/api/hooks/use-leaderboard";
import { useStaffCohortStore } from "@/lib/stores";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

function Content() {
  const { globalCohortId: cohortId, cohorts, setGlobalCohortById } = useStaffCohortStore();
  const { data: config, isError: configError } = useLeaderboardConfig(cohortId || "");
  const update = useUpdateLeaderboardConfig();
  const [settings, setSettings] = useState(false);
  return <StaffLayout><div className="space-y-6"><header className="flex flex-wrap items-start justify-between gap-4"><div><h1 className="staff-page-title">Leaderboard</h1><p className="mt-1 text-sm text-muted-foreground">Published stage standings, shared positions and team results.</p></div><StaffOnly permission="manage"><Button variant="outline" disabled={!cohortId} onClick={()=>setSettings(true)}><Settings className="mr-2 size-4" />Visibility settings</Button></StaffOnly></header>
    <label className="block max-w-sm text-xs font-medium text-muted-foreground">Cohort<select aria-label="Leaderboard cohort" className="mt-2 h-11 w-full rounded-xl border bg-card px-3 text-sm font-medium text-foreground focus:ring-2 focus:ring-ring" value={cohortId || ""} onChange={e=>setGlobalCohortById(e.target.value)}><option value="" disabled>Select a cohort</option>{cohorts.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    {cohortId ? <StageLeaderboard key={cohortId} cohortId={cohortId} staff /> : <div className="rounded-2xl border bg-card p-10 text-center"><Trophy className="mx-auto mb-4 size-8 text-muted-foreground" /><p>Select a cohort to view its standings.</p></div>}
    <Dialog open={settings} onOpenChange={setSettings}><DialogContent><DialogHeader><DialogTitle>Leaderboard visibility</DialogTitle><DialogDescription>These settings control participant visibility. Stage results always require publication. Overall ranking remains unavailable until its formula is agreed.</DialogDescription></DialogHeader>{configError ? <p role="alert">Could not load visibility settings. Reopen this dialog to retry.</p> : <div className="space-y-6 py-4">{([['isPublic','Participant access','Allow participants to view cohort standings.'],['showScores','Show scores','Show published scores alongside positions.']] as const).map(([key,label,hint])=><div key={key} className="flex items-center justify-between gap-4"><div><Label htmlFor={key}>{label}</Label><p className="mt-1 text-xs text-muted-foreground">{hint}</p></div><Switch id={key} checked={config?.[key] ?? false} disabled={!config || update.isPending} onCheckedChange={value=>{if(cohortId)update.mutate({cohortId,config:{[key]:value}});}} /></div>)}</div>}</DialogContent></Dialog>
  </div></StaffLayout>;
}
export default function Page() {return <ProtectedRoute portal="staff"><Content /></ProtectedRoute>;}
