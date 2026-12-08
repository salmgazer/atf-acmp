"use client";
import { WarmupSubmissionForm } from "./warmup-submission-form";
import Link from "next/link";
import { useStage } from "@/lib/api/hooks/use-stages";
import { ProgrammeSubmissionForm } from "./programme-submission-form";
import { StageExtensionControl } from "./stage-extension-control";
import { useTeamWorkflow } from "@/lib/api/hooks/use-team-workflow";
export function WorkflowSubmissionRouter({ stageId }: { stageId: string }) {
  const { data: stage, isLoading, isError } = useStage(stageId);
  const { data: progress } = useTeamWorkflow();
  if (isLoading) return <p>Loading step…</p>;
  if (isError || !stage) return <p role="alert">Could not load this step. Please retry.</p>;
  if (stage.workflowKey === "warmup") return <div className="space-y-5"><StageExtensionControl stageId={stageId} stageName={stage.name} enabled={!!progress?.team} /><WarmupSubmissionForm stageId={stageId} /></div>;
  if (stage.workflowKey === "proposal" || stage.workflowKey === "build") return <div className="space-y-5"><StageExtensionControl stageId={stageId} stageName={stage.name} enabled={!!progress?.team} /><ProgrammeSubmissionForm kind={stage.workflowKey} stageId={stageId} /></div>;
  return <p>This step has no submission form. Historical submissions remain available to staff. <Link href="/participant/submissions" className="underline">View the six steps</Link></p>;
}
