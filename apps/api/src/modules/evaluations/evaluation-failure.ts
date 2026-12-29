import type { EvaluationFailureGuidance } from "@acmp/shared";

/** Explain observed failures without guessing a cause or making another provider call. */
export function evaluationFailureGuidance(job: { status: string; error?: string | null; currentStep?: string | null }): EvaluationFailureGuidance | null {
  const error = job.error || "";
  if (!error && job.status !== "failed") return null;
  const evidence = `${job.currentStep || ""} ${error}`.toLowerCase();
  const automatic = job.status === "pending";
  const guidance = (code: string, title: string, summary: string, actions: string[], retry: EvaluationFailureGuidance["retry"] = "after_correction") =>
    ({ code, title, summary, actions, retry: automatic ? "automatic" as const : retry });
  if (job.status === "cancelled") return guidance("submission_changed", "This attempt was cancelled", "The submission, stage configuration or eligibility changed. This is not a failed assessment of the team's work.", ["Check the team's current submission and stage eligibility.", "Evaluate the current version when it is ready."], "staff_review");
  if (/warmup|deployment|public.*html|https deployment/.test(evidence)) {
    if (/temporarily unavailable|warming|waking|starting up|startup|did not become ready|did not respond|timed?\s?out|econnreset|econnrefused|http (408|425|429|5\d\d)/.test(evidence))
      return guidance("deployment_unavailable", "The submitted app could not be reached yet", "The hosting service did not become ready within the waiting period, or returned a temporary error. A sleeping free host or an unavailable app may cause this; the log does not prove which.", ["Open the submitted URL and allow the hosting service to finish starting.", "Once the actual app opens, retry evaluation. If it still fails, ask the team to check its hosting logs.", "If a corrected submission is needed after the deadline, review a deadline extension."], "staff_review");
    if (/dns|enotfound|eai_again/.test(evidence)) return guidance("deployment_dns", "The app's address could not be resolved", "The deployment hostname could not be found or its DNS lookup failed.", ["Ask the team to verify the deployment URL and domain settings.", "Retry once the URL opens from a normal internet connection."]);
    if (/public.*html|http 200|html application|public https|public internet|redirect|suspended/.test(evidence))
      return guidance("deployment_access", "The submitted URL did not open the web app", "The check could not obtain the app's public web page. The URL may point to a missing page, an API endpoint, a hosting screen or an access restriction.", ["Open the exact deployment URL in a private browser window and let the host finish starting. If the app then works, retry before asking the team to resubmit.", "Ask the team to provide a working public HTTPS app URL, rather than a repository, API endpoint or hosting dashboard.", "Retry once the app opens. Review an extension if the team needs to correct its submission after the deadline."]);
  }
  if (/github|repository|source samples/.test(evidence)) {
    if (/rate limit|http 429|too many requests|quota/.test(evidence)) return guidance("repository_rate_limit", "Repository access is temporarily rate limited", "GitHub has limited requests, so the evaluator could not read the required source. This is an access problem, not a score for the code.", ["Allow the GitHub request limit to reset before retrying.", "If it repeats, ask technical support to check the repository read token and its quota."], "staff_review");
    return guidance("repository_access", "The evaluator could not read the repository", "Required repository source was unavailable or inaccessible.", ["Check that the submitted repository URL is correct and accessible to the evaluator.", "Ask the team to include its application source and README, then retry."]);
  }
  if (/parse.*(?:evaluation|response)|invalid.*(?:json|response)|no scores|returned no result|numeric score|criterion|criteria|rubric/.test(evidence))
    return guidance("invalid_assessment_response", "The evaluation response could not be used", "The provider response was incomplete, unreadable or did not match the required rubric. This does not mean the team's work failed.", ["Retry the evaluation.", "If the same problem repeats, send the technical log to support. Do not ask the team to rewrite its work solely because of this error."], "staff_review");
  if (/429|rate limit|quota|too many requests/.test(evidence)) return guidance("provider_rate_limit", "The evaluation provider has reached a request limit", "The assessment could not finish because the provider limited requests or its quota was exhausted.", ["Wait for the request limit to reset, or check the provider account's quota and billing.", "Retry failed jobs once capacity is available."], "staff_review");
  if (/not configured|api key|credential|unauthorized|authentication|http 401|http 403/.test(evidence)) return guidance("provider_configuration", "Evaluation access needs technical attention", "The evaluator's service configuration or credentials prevented this attempt from finishing.", ["Ask technical support to check the provider configuration and permissions.", "Retry once access is restored; the team does not need to resubmit for this error."], "staff_review");
  if (/document|pdf|docx|mammoth|extract/.test(evidence)) return guidance("document_unreadable", "Supporting evidence could not be read", "The evaluator could not extract the required evidence from a submitted document.", ["Open the attachment and check that it is readable and not password protected.", "If necessary, ask for a readable replacement or use human scoring of the available evidence."]);
  if (/timeout|timed out|econn|network|fetch failed|http 5\d\d|service unavailable/.test(evidence)) return guidance("service_unavailable", "A required service did not respond", "A network or service problem interrupted the assessment. No conclusion about the quality of the work can be drawn from this error.", ["Retry when the service is available.", "If it repeats, ask support to inspect the technical log."], "staff_review");
  return guidance("needs_investigation", "This evaluation needs staff attention", "The attempt did not finish normally. The recorded technical error is available below; its cause has not been confirmed.", ["Review the recorded error and activity before retrying.", "If the next action is unclear, send the job ID and technical log to support."], "staff_review");
}

/** Old workers saved evidence failures on the submission while marking their job completed. */
export function legacyWarmupFailure(job: { status: string; startedAt?: Date | null; completedAt?: Date | null; createdAt?: Date; submissionContext?: { submissionId: string; submissionVersion: number } | null }, submission: { id: string; version: number; status: string; feedback?: any } | null): string | null {
  const result = submission?.feedback?.warmup;
  if (job.status !== "completed" || submission?.status !== "rejected" || result?.passed !== false || result.awaitingPublication || result.qualityScore != null || typeof result.summary !== "string") return null;
  if (job.submissionContext && (job.submissionContext.submissionId !== submission.id || job.submissionContext.submissionVersion !== submission.version)) return null;
  const checked = Date.parse(result.checkedAt), started = new Date(job.startedAt || job.createdAt || "").getTime(), ended = new Date(job.completedAt || "").getTime();
  return Number.isFinite(checked) && checked >= started && checked <= ended + 5000 ? result.summary : null;
}
