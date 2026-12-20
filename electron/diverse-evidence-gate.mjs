import { appendEvent } from "./activity-log.mjs";

/**
 * Require diverse learning evidence (item 77), small slice.
 *
 * `src/types.ts`'s own `LearningEvidence.kind` already names seven evidence
 * kinds (`diagnostic`/`lesson`/`quiz`/`practice`/`self-report`/`note`/
 * `review`), and `src/learning.ts`'s own `addEvidence`/`recommend` already
 * accept any of them, in any quantity, to ratchet mastery — ten quiz
 * attempts and zero practice attempts cross the same 0.75 threshold as one
 * of each. This module adds the narrower acceptance rule this item names:
 * mastery evidence is only accepted once *both* a source-grounded item (the
 * learner read or cited real code) and a test-grounded item (the learner's
 * claim was actually checked by running something) are independently
 * present — one strong item of a single kind is not a substitute for the
 * other.
 *
 * Confirmed by grep before writing a line here: zero prior matches for
 * `EVIDENCE_DIMENSIONS`/`classifyEvidenceDimension`/
 * `decideEvidenceDiversity` anywhere in `electron/*.mjs`.
 *
 * `LearningEvidence.kind` does not itself say "this came from reading code"
 * versus "this came from a run", so this module does not stretch that enum
 * to mean something it was not designed for. Classification instead reads
 * each evidence item's own `source` ("explanation-grader" |
 * "executable-quiz" | "counterexample-lab" | ...) — the exact module name
 * that already produced the underlying grade — and maps it onto this
 * item's two dimensions deterministically, so this mapping can be extended
 * the day a new grader is added without inventing a parallel taxonomy.
 */

export const DIVERSE_EVIDENCE_VERSION = 1;

/** The two independent dimensions this item names. */
export const EVIDENCE_DIMENSIONS = ["source", "test"];

/** Which existing grading module's evidence counts as which dimension. */
const SOURCE_MODULES = new Set(["explanation-grader", "localization", "call-chain", "epistemic-vigilance-gate", "error-refutation"]);
const TEST_MODULES = new Set(["executable-quiz", "counterexample-lab", "program-state-tracing", "race-grader"]);

/**
 * Which dimension (`"source"`, `"test"`, both, or neither) one evidence
 * item counts toward. An item naming a module in neither set is honestly
 * `[]` — it is not silently assumed to count for diversity.
 */
export function classifyEvidenceDimension(evidenceItem) {
  const module = evidenceItem?.source;
  const dimensions = [];
  if (SOURCE_MODULES.has(module)) dimensions.push("source");
  if (TEST_MODULES.has(module)) dimensions.push("test");
  return dimensions;
}

/**
 * Decide whether a set of evidence items (each `{ source, correct, ... }`)
 * satisfies the diversity requirement. Only items with `correct: true`
 * count — ungraded or failing attempts are not evidence of mastery,
 * diverse or otherwise.
 */
export function decideEvidenceDiversity(evidenceItems) {
  const passing = (evidenceItems ?? []).filter((item) => item?.correct === true);
  const dimensionsPresent = new Set(passing.flatMap((item) => classifyEvidenceDimension(item)));
  const hasSource = dimensionsPresent.has("source");
  const hasTest = dimensionsPresent.has("test");
  const satisfied = hasSource && hasTest;
  const missing = EVIDENCE_DIMENSIONS.filter((dimension) => !dimensionsPresent.has(dimension));
  return {
    version: DIVERSE_EVIDENCE_VERSION,
    satisfied,
    hasSource,
    hasTest,
    missing,
    reason: satisfied
      ? null
      : `mastery evidence must include a passing source-grounded item and a passing test-grounded item, independently; missing: ${missing.join(", ")}.`,
  };
}

/**
 * The actual gate: a skill whose raw mastery number has crossed the
 * promotion threshold may only promote once [`decideEvidenceDiversity`]
 * says the diversity requirement is satisfied. Below-threshold skills are
 * never touched here, the same "only make promotion harder" discipline
 * `transfer-mastery-gate.mjs`'s own `decideMasteryPromotionOnTransfer`
 * already follows.
 */
export function gateMasteryOnEvidenceDiversity(crossedThreshold, evidenceItems) {
  if (!crossedThreshold) {
    return { version: DIVERSE_EVIDENCE_VERSION, promote: false, status: "below-threshold", diversity: null };
  }
  const diversity = decideEvidenceDiversity(evidenceItems);
  return {
    version: DIVERSE_EVIDENCE_VERSION,
    promote: diversity.satisfied,
    status: diversity.satisfied ? "confirmed" : "blocked-pending-diverse-evidence",
    diversity,
  };
}

export function recordEvidenceDiversityDecision(directory, repositoryId, skillId, decision) {
  return appendEvent(directory, repositoryId, {
    kind: "evidence-diversity-gate",
    skillId,
    status: decision.status,
    promote: decision.promote,
    hasSource: decision.diversity?.hasSource ?? null,
    hasTest: decision.diversity?.hasTest ?? null,
  });
}
