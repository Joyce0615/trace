import { appendEvent } from "./activity-log.mjs";

/**
 * Require a prediction before an AI explanation is revealed (item 71), small
 * slice.
 *
 * `activities.mjs`'s own `buildPredictions`/`gradePrediction` already grade a
 * committed guess against an index-derived answer, and
 * `cognitive-offload-guard.mjs`'s own `gateHighAssistanceOutput` already
 * gates a *finished-solution* request behind a passing prediction or
 * explanation. Neither one stops the ordinary "ask the tutor to explain this
 * code" path (`agents:ask`'s own `askAgent`) from answering a question the
 * learner never committed a guess to first — that path has no prediction
 * requirement at all, gated or otherwise. This module adds exactly that one
 * narrower gate, in front of revealing *any* AI explanation, not only a
 * flagged request: a prediction must be recorded, for this exact question,
 * before the explanation text may be shown.
 *
 * Confirmed by grep before writing a line here: zero prior matches for
 * `requirePredictionBeforeReveal`/`gateExplanationReveal`/
 * `PredictionBeforeRevealError` anywhere in `electron/*.mjs`.
 *
 * Deliberately narrow: this does not grade the prediction (a bare guess
 * counts, same as `activities.mjs`'s own ungraded free-text predictions can);
 * it only enforces that one was made, for the same question, before the
 * explanation it is paired with is released. Grading quality of guesses is
 * `activities.mjs`'s job already.
 */

export const PREDICTION_BEFORE_REVEAL_VERSION = 1;

/** The shortest prediction text that counts as a real guess rather than a placeholder. */
export const MIN_PREDICTION_CHARS = 3;

/** A stable key tying one prediction to the explanation it must precede. */
export function predictionRevealKey(repositoryId, questionId) {
  return `${repositoryId}|${questionId}`;
}

/** Is this a usable prediction: real text, recorded before `explanationReadyAt`? */
export function validatePrediction(prediction, explanationReadyAt) {
  const text = String(prediction?.text ?? "").trim();
  if (text.length < MIN_PREDICTION_CHARS) {
    return { valid: false, reason: `prediction needs at least ${MIN_PREDICTION_CHARS} characters` };
  }
  const recordedAt = Date.parse(prediction?.recordedAt);
  const readyAt = Date.parse(explanationReadyAt);
  if (!Number.isFinite(recordedAt)) return { valid: false, reason: "prediction has no recorded timestamp" };
  if (!Number.isFinite(readyAt)) return { valid: false, reason: "explanation has no ready timestamp to compare against" };
  if (recordedAt > readyAt) return { valid: false, reason: "prediction was recorded after the explanation became available" };
  return { valid: true, reason: null };
}

/**
 * Decide whether an AI explanation may be revealed for `questionId`. `prior`
 * is every prediction already on record for this repository+question pair
 * (oldest first); only one of them needs to validate. The explanation text
 * itself never enters this function — this module only ever returns a
 * boolean and a reason, never the content it is gating.
 */
export function gateExplanationReveal({ repositoryId, questionId, explanationReadyAt, priorPredictions = [] }) {
  if (!repositoryId || !questionId) {
    return { version: PREDICTION_BEFORE_REVEAL_VERSION, allowed: false, reason: "a repository and question id are required", satisfiedBy: null };
  }
  const checked = priorPredictions.map((prediction) => ({ prediction, check: validatePrediction(prediction, explanationReadyAt) }));
  const accepted = checked.find((entry) => entry.check.valid);
  if (!accepted) {
    const reasons = checked.map((entry) => entry.check.reason);
    return {
      version: PREDICTION_BEFORE_REVEAL_VERSION,
      allowed: false,
      satisfiedBy: null,
      reason: reasons.length
        ? `no valid prediction on record: ${reasons.join("; ")}`
        : "no prediction was recorded before this explanation",
    };
  }
  return {
    version: PREDICTION_BEFORE_REVEAL_VERSION,
    allowed: true,
    satisfiedBy: accepted.prediction.id ?? null,
    reason: null,
  };
}

/**
 * Reveal, or refuse to reveal, one explanation. `buildExplanation` is only
 * invoked once the gate has already allowed the reveal — a caller that wires
 * this in front of a real tutor call therefore never even constructs (let
 * alone sends to the renderer) the explanation text unless the gate passed.
 */
export function revealExplanationIfPredicted(gate, buildExplanation) {
  if (!gate.allowed) {
    return { version: PREDICTION_BEFORE_REVEAL_VERSION, revealed: false, reason: gate.reason, explanation: null };
  }
  return { version: PREDICTION_BEFORE_REVEAL_VERSION, revealed: true, reason: null, explanation: buildExplanation() };
}

export function recordPredictionBeforeReveal(directory, repositoryId, questionId, gate) {
  return appendEvent(directory, repositoryId, {
    kind: "prediction-before-reveal",
    questionId,
    allowed: gate.allowed,
    satisfiedBy: gate.satisfiedBy,
    reason: gate.reason,
  });
}
