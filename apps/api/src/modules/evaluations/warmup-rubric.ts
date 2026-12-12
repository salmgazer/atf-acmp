import type { AIScoreResult } from "@/database/entities/evaluation.entity";
import type { EvaluationRubric } from "./gemini.service";

export const WARMUP_RUBRIC: EvaluationRubric = {
  criteria: [
    { id: "deployment", name: "Deployment", maxScore: 3, weight: 20,
      description: "1: Reachable HTML is a placeholder or has a weak connection to the submitted app. 2: The deployed page and source show the same to-do app. 3: They also show clear, consistent wiring of the deployed entry point and scripts." },
    { id: "create_task", name: "Task creation", maxScore: 3, weight: 20,
      description: "1: An input or partial handler exists. 2: An implemented handler adds a task and displays it in the list. 3: It also handles empty or invalid input with usable feedback." },
    { id: "complete_task", name: "Task completion", maxScore: 3, weight: 20,
      description: "1: A checkbox or partial handler exists. 2: Users can change a task's completion state and see the change. 3: Users can reliably undo completion and interact with multiple tasks independently." },
    { id: "delete_task", name: "Task deletion", maxScore: 3, weight: 15,
      description: "1: A delete control or partial handler exists. 2: An implemented handler removes the selected task. 3: It also preserves the identity and state of other tasks, including across list updates." },
    { id: "persistence", name: "Persistence", maxScore: 3, weight: 15,
      description: "1: Storage is partial, such as saving only task titles. 2: The app saves and restores tasks and their state across reloads. 3: It also handles missing, invalid or inaccessible storage gracefully." },
    { id: "usability", name: "Usability and accessibility", maxScore: 3, weight: 10,
      description: "1: Basic controls are visible with unclear labels or feedback. 2: The app has clear labels and understandable task state. 3: It also provides semantic controls, keyboard operation and useful empty or error states." },
  ],
};

export const WARMUP_EVIDENCE_INSTRUCTIONS = [
  "Score the deployed to-do list exercise using the six criteria above. For each criterion, use exactly one integer from 0 to 3. Use 0 when the feature is absent, contradicted by the evidence, or unsupported by the supplied evidence. Apply the listed descriptions for 1, 2, and 3.",
  "Cite a source filename, behavior visible in the fetched HTML, or a specific evidence gap for every score. A README claim, disabled control, incomplete handler, or static example alone never demonstrates a working feature.",
  "The deployment was independently fetched over HTTPS and served HTML. Reachable HTML does not establish working interactions. Do not claim that you ran the app, tested it in a browser, or verified a feature at runtime.",
  "The application must be a to-do list. For an unrelated app, award 0 for deployment as a to-do app and 0 for each task feature it does not implement. Explain what the team implemented and the most important next improvements. The platform determines the final pass decision from the criterion scores.",
].join("\n");

const requiredCriteria = ["deployment", "create_task", "complete_task"];

export function unmetWarmupRequirements(scores: AIScoreResult[]): string[] {
  return WARMUP_RUBRIC.criteria.filter(criterion => requiredCriteria.includes(criterion.id) &&
    !scores.some(score => score.criterionId === criterion.id && score.score >= 2))
    .map(criterion => criterion.name);
}
