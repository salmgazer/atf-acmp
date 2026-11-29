export interface ScheduleStage { id: string; workflowKey?: string | null; previousStageId?: string | null; allowedDays?: number | null; allowanceHistory?: Array<{ effectiveAt: string; days: number }> }
export interface ScheduleRecord { stageId: string; contextBriefId: string | null; startedAt: Date | null; dueAt: Date | null; completedAt: Date | null; allowanceDays: number | null }

/** A deadline is frozen when its clock starts; later configuration edits affect future clocks. */
export function rollingSchedule(stages: ScheduleStage[], events: Map<string, Date | null>, old: ScheduleRecord[], baseline: Date, briefId: string | null): ScheduleRecord[] {
  return stages.map(stage => {
    const contextBriefId = ["proposal", "warmup", "evaluation", "build"].includes(stage.workflowKey || "") ? briefId : null;
    const previous = stage.previousStageId ? events.get(stage.previousStageId) : null;
    const completed = events.get(stage.id) || null;
    const saved = old.find(row => row.stageId === stage.id && row.contextBriefId === contextBriefId);
    const startedAt = saved?.startedAt || (stage.workflowKey === "team" ? completed : previous ? new Date(Math.max(previous.getTime(), completed && completed.getTime() < baseline.getTime() ? 0 : baseline.getTime())) : null);
    const history = stage.allowanceHistory?.filter(item => startedAt && Date.parse(item.effectiveAt) <= startedAt.getTime()).sort((a, b) => Date.parse(b.effectiveAt) - Date.parse(a.effectiveAt));
    const allowanceDays = saved?.startedAt ? saved.allowanceDays : history?.[0]?.days ?? stage.allowedDays ?? null;
    const dueAt = saved?.startedAt ? saved.dueAt : completed && completed.getTime() < baseline.getTime() ? null : startedAt && allowanceDays ? new Date(startedAt.getTime() + allowanceDays * 86400000) : null;
    return { stageId: stage.id, contextBriefId, startedAt, dueAt, completedAt: completed ? saved?.completedAt || completed : null, allowanceDays };
  });
}
