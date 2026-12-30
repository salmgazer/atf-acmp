import { evaluationFailureGuidance, legacyWarmupFailure } from "./evaluation-failure";

describe("Staff evaluation failure guidance", () => {
  it.each([
    ["The deployment must serve a publicly accessible HTML web app (HTTP 200)", "deployment_access", "private browser"],
    ["Warmup deployment did not become ready within 120 seconds", "deployment_unavailable", "hosting logs"],
    ["Warmup deployment temporarily unavailable (HTTP 503)", "deployment_unavailable", "retry"],
    ["Deployment DNS lookup timed out", "deployment_unavailable", "retry"],
    ["GitHub API rate limit exceeded", "repository_rate_limit", "token"],
    ["Repository source is unavailable for evaluation", "repository_access", "README"],
    ["Failed to parse AI evaluation response", "invalid_assessment_response", "rewrite"],
    ["Failed to parse AI evaluation response: Criterion problem requires a numeric score from 0 to 5.", "invalid_assessment_response", "rewrite"],
    ["AI review returned an unknown criterion ID", "invalid_assessment_response", "Retry"],
    ["Provider HTTP 429", "provider_rate_limit", "quota"],
    ["Gemini AI service is not configured", "provider_configuration", "support"],
    ["Could not extract document.pdf", "document_unreadable", "attachment"],
    ["fetch failed", "service_unavailable", "support"],
    ["Unexpected internal problem", "needs_investigation", "job ID"],
  ])("explains %s and suggests an appropriate action", (error, code, action) => {
    const result = evaluationFailureGuidance({ status: "failed", error })!;
    expect(result.code).toBe(code); expect(result.actions.join(" ")).toContain(action);
    expect(result.summary).not.toContain("Unexpected internal problem");
  });
  it("distinguishes queued automatic retries, cancellations and missing historical errors", () => {
    expect(evaluationFailureGuidance({status:"pending",error:"Provider HTTP 429"})?.retry).toBe("automatic");
    expect(evaluationFailureGuidance({status:"cancelled",error:"Submission changed"})?.code).toBe("submission_changed");
    expect(evaluationFailureGuidance({status:"failed"})?.code).toBe("needs_investigation");
    expect(evaluationFailureGuidance({status:"completed"})).toBeNull();
    expect(evaluationFailureGuidance({status:"processing"})).toBeNull();
  });
  it("does not echo a secret-bearing technical error into the generated explanation", () => {
    const result = evaluationFailureGuidance({status:"failed",error:"API key secret-value is invalid"});
    expect(JSON.stringify(result)).not.toContain("secret-value");
  });
  it("recovers only the legacy evidence problem belonging to this job and submission version", () => {
    const job={status:"completed",startedAt:new Date('2026-12-18T10:33:00Z'),completedAt:new Date('2026-12-18T10:33:32Z'),submissionContext:{submissionId:'submission',submissionVersion:1}};
    const sub={id:'submission',version:1,status:'rejected',feedback:{warmup:{passed:false,checkedAt:'2026-12-18T10:33:31Z',summary:'The deployment must serve a publicly accessible HTML web app (HTTP 200)'}}};
    const before=JSON.stringify(sub);expect(legacyWarmupFailure(job,sub)).toContain('HTTP 200');expect(JSON.stringify(sub)).toBe(before);
    expect(legacyWarmupFailure(job,{...sub,version:2})).toBeNull();
    expect(legacyWarmupFailure({...job,startedAt:new Date('2026-12-20')},sub)).toBeNull();
    expect(legacyWarmupFailure(job,{...sub,feedback:{warmup:{...sub.feedback.warmup,qualityScore:0}}})).toBeNull();
    expect(legacyWarmupFailure(job,{...sub,feedback:{warmup:{...sub.feedback.warmup,awaitingPublication:true}}})).toBeNull();
  });
});
