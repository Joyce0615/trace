import { checkCitations } from "./explanation-grader.mjs";
import { appendEvent } from "./activity-log.mjs";

/**
 * Controlled error-refutation exercise (item 72), small slice.
 *
 * `misconception.mjs`'s own probes already hand a learner a multiple-choice
 * distractor, and `epistemic-vigilance-gate.mjs`'s own
 * `scoreEvidenceLocationStage` already reuses `explanation-grader.mjs`'s own
 * `checkCitations` to require a real `path:line` citation. Neither one asks
 * a learner to find a specific *intentionally wrong explanation* planted
 * among otherwise-correct statements and then cite the source evidence that
 * refutes it — that is a different skill from picking an option or
 * supporting a claim already known to be correct. This module adds exactly
 * that one exercise shape, reusing `checkCitations` unmodified for the
 * evidence half rather than re-deriving citation parsing.
 *
 * Confirmed by grep before writing a line here: zero prior matches for
 * `buildRefutationExercise`/`gradeRefutation`/`publicRefutationExercise`
 * anywhere in `electron/*.mjs`.
 *
 * The exercise author (a caller, not this module — this module carries no
 * content of its own) supplies a set of explanations about real code, with
 * exactly one marked as the intentionally wrong one and why. The public view
 * never carries which one that is or the stated reason; grading reveals both
 * only after a submission, and only credits a learner who both names the
 * right explanation and backs the refutation with a citation that resolves
 * in the real repository.
 */

export const ERROR_REFUTATION_VERSION = 1;

/**
 * Build the exercise from a caller-authored set of explanations. Exactly one
 * entry must be marked `correct: false` (the intentionally wrong one); every
 * other entry must be `correct: true`. A set that does not have exactly one
 * wrong entry is rejected at construction time, before anything is shown to
 * a learner — a "trick question" with zero or multiple wrong entries is not
 * a controlled exercise.
 */
export function buildRefutationExercise(id, explanations) {
  const entries = explanations ?? [];
  if (entries.length < 2) {
    return { available: false, version: ERROR_REFUTATION_VERSION, reason: "at least two explanations are required: one wrong, the rest correct." };
  }
  if (entries.some((entry) => entry.correct !== true && entry.correct !== false)) {
    return { available: false, version: ERROR_REFUTATION_VERSION, reason: "every explanation must be marked correct: true or correct: false." };
  }
  const wrong = entries.filter((entry) => entry.correct === false);
  if (wrong.length !== 1) {
    return { available: false, version: ERROR_REFUTATION_VERSION, reason: `exactly one explanation must be marked intentionally wrong; found ${wrong.length}.` };
  }
  return {
    available: true,
    version: ERROR_REFUTATION_VERSION,
    id,
    explanations: entries.map((entry) => ({ id: entry.id, text: entry.text })),
    wrongId: wrong[0].id,
    wrongReason: wrong[0].reason ?? null,
  };
}

/** What the renderer may see: the statements, never which one is wrong or why. */
export function publicRefutationExercise(exercise) {
  if (!exercise?.available) return exercise;
  return { available: true, version: exercise.version, id: exercise.id, explanations: exercise.explanations };
}

/**
 * Grade one submission. `citationText` is scanned with
 * `explanation-grader.mjs`'s own `checkCitations`, unmodified, against the
 * real repository the exercise's anchors came from — a citation to a file
 * this repository does not contain does not count as evidence, however
 * confidently it is written.
 */
export function gradeRefutation(exercise, submission, repository) {
  if (!exercise?.available) {
    return { version: ERROR_REFUTATION_VERSION, passed: false, reason: "exercise is not available to grade." };
  }
  const identifiedCorrectly = submission?.identifiedId === exercise.wrongId;
  const citations = checkCitations(submission?.citationText, repository);
  const validCitations = citations.filter((citation) => citation.valid);
  const citesEvidence = validCitations.length > 0;
  const passed = identifiedCorrectly && citesEvidence;
  return {
    version: ERROR_REFUTATION_VERSION,
    passed,
    identifiedCorrectly,
    citesEvidence,
    citations,
    wrongId: exercise.wrongId,
    wrongReason: exercise.wrongReason,
    reason: passed
      ? null
      : !identifiedCorrectly
        ? "did not identify the intentionally wrong explanation."
        : "identified the wrong explanation, but cited no repository evidence that resolves to a real file.",
  };
}

export function recordRefutationOutcome(directory, repositoryId, exerciseId, grade) {
  return appendEvent(directory, repositoryId, {
    kind: "error-refutation",
    exerciseId,
    passed: grade.passed,
    identifiedCorrectly: grade.identifiedCorrectly,
    citesEvidence: grade.citesEvidence,
  });
}
