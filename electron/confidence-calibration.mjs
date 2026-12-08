import { MIN_SAMPLE } from "./analytics.mjs";
import { appendEvent } from "./activity-log.mjs";

/**
 * Metacognitive confidence calibration (item 65), small slice.
 *
 * `activities.mjs` scores a Brier value per prediction only. This adds, over any
 * set of `{ confidence, correct, rationale?, evidenceIds? }` records: Brier,
 * expected calibration error (ECE, equal-width bins), and the two trigger rules
 * the item names: a *confident error* and a *correct answer with no supporting
 * evidence*. Triggers produce evidence tasks, never a mastery change. A sample
 * below `MIN_SAMPLE` abstains rather than reporting a calibration number.
 */

export const CONFIDENCE_CALIBRATION_VERSION = 1;
export const CONFIDENT_THRESHOLD = 0.8;
export const ECE_BINS = 5;
export const MIN_RATIONALE_WORDS = 4;

function round(value, places = 4) {
  return Number(Number(value).toFixed(places));
}

/** Keep only records with a usable confidence in [0,1] and a boolean outcome. */
export function usableRecords(records) {
  return (records ?? []).filter((record) => Number.isFinite(record?.confidence) && record.confidence >= 0 && record.confidence <= 1 && typeof record.correct === "boolean");
}

export function brierScore(records) {
  const usable = usableRecords(records);
  if (!usable.length) return null;
  return round(usable.reduce((sum, record) => sum + (record.confidence - (record.correct ? 1 : 0)) ** 2, 0) / usable.length);
}

export function expectedCalibrationError(records, bins = ECE_BINS) {
  const usable = usableRecords(records);
  if (!usable.length) return null;
  let total = 0;
  for (let index = 0; index < bins; index += 1) {
    const lower = index / bins;
    const upper = (index + 1) / bins;
    const inBin = usable.filter((record) => record.confidence >= lower && (index === bins - 1 ? record.confidence <= upper : record.confidence < upper));
    if (!inBin.length) continue;
    const accuracy = inBin.filter((record) => record.correct).length / inBin.length;
    const confidence = inBin.reduce((sum, record) => sum + record.confidence, 0) / inBin.length;
    total += (inBin.length / usable.length) * Math.abs(accuracy - confidence);
  }
  return round(total);
}

/** A rationale that names something checkable: enough words, not a bare assertion. */
export function hasRationale(record) {
  return String(record?.rationale ?? "").trim().split(/\s+/).filter(Boolean).length >= MIN_RATIONALE_WORDS;
}

/** Which records need an evidence task, and why. */
export function evidenceTriggers(records, { threshold = CONFIDENT_THRESHOLD } = {}) {
  const triggers = [];
  for (const record of usableRecords(records)) {
    if (!record.correct && record.confidence >= threshold) {
      triggers.push({ id: record.id ?? null, reason: "confident-error", task: "Re-derive the answer from the code and say what the wrong belief was." });
    } else if (record.correct && !hasRationale(record) && !(record.evidenceIds ?? []).length) {
      triggers.push({ id: record.id ?? null, reason: "correct-without-evidence", task: "Point to the line or run output that supports your answer." });
    }
  }
  return triggers;
}

export function calibrationReport(records, options = {}) {
  const usable = usableRecords(records);
  const minimum = options.minimum ?? MIN_SAMPLE;
  const enough = usable.length >= minimum;
  return {
    version: CONFIDENCE_CALIBRATION_VERSION,
    samples: usable.length,
    required: minimum,
    brier: enough ? brierScore(usable) : null,
    ece: enough ? expectedCalibrationError(usable) : null,
    verdict: enough ? "measured" : "insufficient-evidence",
    triggers: evidenceTriggers(usable, options),
  };
}

export function recordCalibration(directory, repositoryId, report) {
  return appendEvent(directory, repositoryId, {
    kind: "confidence-calibration",
    samples: report.samples,
    brier: report.brier,
    ece: report.ece,
    triggers: report.triggers.map((trigger) => trigger.reason),
  });
}
