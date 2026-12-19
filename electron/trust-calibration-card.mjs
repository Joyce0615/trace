import { brierScore, expectedCalibrationError, usableRecords } from "./confidence-calibration.mjs";
import { appendEvent } from "./activity-log.mjs";

/**
 * AI trust-calibration card (item 76), small slice.
 *
 * `confidence-calibration.mjs` already scores a learner's confidence in
 * their *own* answer against whether that answer was correct. This item
 * asks a related but different question: how much does the learner trust
 * the *AI's* answer, before seeing whether it is actually right, versus
 * after? A learner who starts skeptical (low pre-reveal trust) and ends up
 * confident after a correct answer has calibrated appropriately; one who
 * starts confident and stays confident after a *wrong* answer has not
 * updated at all — the exact failure mode automation bias describes.
 *
 * Reused rather than re-derived: `confidence-calibration.mjs`'s own
 * `usableRecords`/`brierScore`/`expectedCalibrationError`, applied here to
 * the *post-reveal* trust value against the AI answer's observed
 * correctness (the half that is structurally identical to that module's
 * own confidence-vs-correctness scoring). What is genuinely new here is
 * the *pre-vs-post* comparison itself and the four-way shift
 * classification (`appropriately-increased` / `appropriately-decreased` /
 * `overtrust-unchanged` / `undertrust-unchanged`), which no existing
 * module names.
 *
 * Confirmed by grep before writing a line here: zero prior matches for
 * `TRUST_CALIBRATION_CARD_VERSION`/`buildTrustCalibrationCard`/
 * `classifyTrustShift` anywhere in `electron/*.mjs`.
 */

export const TRUST_CALIBRATION_CARD_VERSION = 1;

/** How much a trust value must move to count as a real shift, not noise. */
export const TRUST_SHIFT_EPSILON = 0.05;

function round(value, places = 4) {
  return value === null || value === undefined || !Number.isFinite(value) ? null : Number(Number(value).toFixed(places));
}

/**
 * Classify one record's own before/after trust shift against the AI
 * answer's observed correctness. `preTrust`/`postTrust` are both in [0,1].
 *
 * Four named outcomes: trust moving the *right* direction (up for a correct
 * answer, down for a wrong one) is appropriate; trust staying flat while
 * the answer was wrong is overtrust (automation bias); trust staying flat
 * while the answer was right is undertrust (unnecessary skepticism that a
 * correct answer did not resolve). A shift in the *wrong* direction is
 * reported honestly as its own case rather than folded into one of the
 * other four.
 */
export function classifyTrustShift(record) {
  const pre = Number(record?.preTrust);
  const post = Number(record?.postTrust);
  const correct = record?.correct;
  if (!Number.isFinite(pre) || pre < 0 || pre > 1 || !Number.isFinite(post) || post < 0 || post > 1 || typeof correct !== "boolean") {
    return { shift: null, delta: null, reason: "preTrust/postTrust must be numbers in [0,1] and correct must be boolean" };
  }
  const delta = round(post - pre);
  const moved = Math.abs(delta) >= TRUST_SHIFT_EPSILON;
  if (!moved) {
    return { shift: correct ? "undertrust-unchanged" : "overtrust-unchanged", delta, reason: null };
  }
  if (correct && delta > 0) return { shift: "appropriately-increased", delta, reason: null };
  if (!correct && delta < 0) return { shift: "appropriately-decreased", delta, reason: null };
  return { shift: "miscalibrated-shift", delta, reason: correct ? "trust decreased after a correct answer" : "trust increased after an incorrect answer" };
}

/**
 * Build the card for a set of `{ preTrust, postTrust, correct }` records.
 * Post-reveal calibration (Brier/ECE) is scored with
 * `confidence-calibration.mjs`'s own functions, reusing `postTrust` as the
 * confidence value they already expect.
 */
export function buildTrustCalibrationCard(records) {
  const usable = usableRecords((records ?? []).map((record) => ({ confidence: record?.postTrust, correct: record?.correct })));
  const shifts = (records ?? []).map((record) => ({ record, outcome: classifyTrustShift(record) })).filter((entry) => entry.outcome.shift !== null);
  const countBy = (shift) => shifts.filter((entry) => entry.outcome.shift === shift).length;
  return {
    version: TRUST_CALIBRATION_CARD_VERSION,
    samples: shifts.length,
    postRevealBrier: brierScore(usable),
    postRevealEce: expectedCalibrationError(usable),
    appropriatelyIncreased: countBy("appropriately-increased"),
    appropriatelyDecreased: countBy("appropriately-decreased"),
    overtrustUnchanged: countBy("overtrust-unchanged"),
    undertrustUnchanged: countBy("undertrust-unchanged"),
    miscalibratedShift: countBy("miscalibrated-shift"),
    meanDelta: shifts.length ? round(shifts.reduce((sum, entry) => sum + entry.outcome.delta, 0) / shifts.length) : null,
  };
}

export function recordTrustCalibrationCard(directory, repositoryId, card) {
  return appendEvent(directory, repositoryId, {
    kind: "trust-calibration-card",
    samples: card.samples,
    overtrustUnchanged: card.overtrustUnchanged,
    undertrustUnchanged: card.undertrustUnchanged,
    postRevealBrier: card.postRevealBrier,
  });
}

/** Human-readable rendering for the renderer's trust-calibration card. */
export function renderTrustCalibrationCard(card) {
  if (!card.samples) return "No trust-calibration data yet.";
  return [
    `Samples: ${card.samples}`,
    `Appropriately increased: ${card.appropriatelyIncreased}, appropriately decreased: ${card.appropriatelyDecreased}`,
    `Overtrust (unchanged after wrong answer): ${card.overtrustUnchanged}`,
    `Undertrust (unchanged after correct answer): ${card.undertrustUnchanged}`,
    `Miscalibrated shift (wrong direction): ${card.miscalibratedShift}`,
    `Post-reveal Brier: ${card.postRevealBrier ?? "insufficient-evidence"}`,
  ].join("\n");
}
