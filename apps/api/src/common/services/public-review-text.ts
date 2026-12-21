/** Remove evaluator implementation wording without altering AI subject matter in a project. */
export function publicReviewText(value?: string | null): string | null | undefined {
  if (value == null) return value;
  return value.replace(/\bapproved by AI\b/gi, "Approved")
    .replace(/\bAI requested changes\b/gi, "Changes requested")
    .replace(/\bAI[- ](?:assisted|powered|generated|based) (evaluation|assessment|review|feedback|scor(?:e|es|ing))\b/gi, "$1")
    .replace(/\bAI (evaluation|assessment|review|approval|feedback|scor(?:e|es|ing))\b/gi, "$1")
    .replace(/\b(?:evaluated|reviewed|scored|assessed) by (?:the )?AI\b/gi, "Assessed")
    .replace(/\b(?:the )?AI (evaluator|reviewer)\b/gi, "the evaluation")
    .replace(/\b(?:Gemini|GPT)[ -]?[0-9][\w.:-]*\b/gi, "the evaluation service");
}

export function publicStageView(stage: any) {
  if (!stage) return stage;
  const { requiresAiEvaluation: _ai, evaluationPrompt: _prompt, aiWeight: _aiWeight, humanWeight: _humanWeight, ...visible } = stage;
  const { proposalAiAutoApproval: _approval, ...requirements } = visible.requirements || {};
  return { ...visible, instructions: publicReviewText(visible.instructions), description: publicReviewText(visible.description), requirements };
}
