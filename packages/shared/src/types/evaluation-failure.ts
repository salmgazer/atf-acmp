/** Staff-only operational guidance; this is not a published assessment or score. */
export interface EvaluationFailureGuidance {
  code: string;
  title: string;
  summary: string;
  actions: string[];
  retry: "automatic" | "after_correction" | "staff_review";
}
