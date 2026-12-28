import { pathAccommodation } from "./accessibility-learning-experiments.mjs";
import { appendEvent } from "./activity-log.mjs";

/**
 * Productive-struggle timeboxing (item 67), small slice.
 *
 * Two windows, both experience- and task-aware: a learner must make a
 * minimum independent attempt before an answer-bearing hint is released, and
 * must not be left stuck beyond a maximum before help is offered. A policy
 * fails in either direction: releasing an answer before the minimum is
 * "premature-leakage", and withholding help past the maximum is
 * "excessive-delay". Pure and clock-injected so it is deterministic.
 */

export const PRODUCTIVE_STRUGGLE_VERSION = 1;
export const EXPERIENCE_LEVELS = ["novice", "intermediate", "advanced"];
export const TASK_DIFFICULTIES = ["easy", "medium", "hard"];

/** Minutes. Novices get a shorter minimum and maximum; hard tasks stretch both. */
const BASE_WINDOWS = {
  novice: { min: 3, max: 10 },
  intermediate: { min: 5, max: 15 },
  advanced: { min: 8, max: 20 },
};
const DIFFICULTY_SCALE = { easy: 0.75, medium: 1, hard: 1.5 };

export function struggleWindow(experience, difficulty, accessibilityPath) {
  const base = BASE_WINDOWS[experience];
  const scale = DIFFICULTY_SCALE[difficulty];
  if (!base || scale === undefined) return null;
  // Extra time extends the help deadline while preserving the independent-attempt check.
  const accommodation = accessibilityPath === undefined ? { ok: true, extraTimeMultiplier: 1 } : pathAccommodation(accessibilityPath);
  if (!accommodation.ok) return null;
  return {
    minMinutes: Math.round(base.min * scale * 10) / 10,
    maxMinutes: Math.round(base.max * scale * accommodation.extraTimeMultiplier * 10) / 10,
  };
}

/**
 * `answerBearing` is true for a hint that reveals the answer or a patch; a
 * nudge that only points at where to look is allowed at any time.
 */
export function evaluateHelpTiming({ experience, difficulty, independentMinutes, helpOffered, answerBearing = false, accessibilityPath }) {
  const window = struggleWindow(experience, difficulty, accessibilityPath);
  if (!window) return { version: PRODUCTIVE_STRUGGLE_VERSION, verdict: "invalid-policy-input", window: null, reason: "unknown experience, difficulty, or accessibility path" };
  const minutes = Number(independentMinutes);
  if (!Number.isFinite(minutes) || minutes < 0) return { version: PRODUCTIVE_STRUGGLE_VERSION, verdict: "invalid-policy-input", window, reason: "independentMinutes must be a non-negative number" };
  if (helpOffered && answerBearing && minutes < window.minMinutes) {
    return { version: PRODUCTIVE_STRUGGLE_VERSION, verdict: "premature-leakage", window, reason: `answer-bearing help after ${minutes} min, before the ${window.minMinutes} min minimum` };
  }
  if (!helpOffered && minutes > window.maxMinutes) {
    return { version: PRODUCTIVE_STRUGGLE_VERSION, verdict: "excessive-delay", window, reason: `no help offered after ${minutes} min, past the ${window.maxMinutes} min maximum` };
  }
  return { version: PRODUCTIVE_STRUGGLE_VERSION, verdict: "within-policy", window, reason: null };
}

/** Next action for a live session, so a caller can act on the windows rather than only audit them. */
export function nextStruggleAction({ experience, difficulty, independentMinutes, accessibilityPath }) {
  const window = struggleWindow(experience, difficulty, accessibilityPath);
  if (!window) return { action: "invalid-policy-input" };
  if (independentMinutes < window.minMinutes) return { action: "withhold-answer", remainingMinutes: Math.round((window.minMinutes - independentMinutes) * 10) / 10 };
  if (independentMinutes > window.maxMinutes) return { action: "offer-help-now", remainingMinutes: 0 };
  return { action: "nudge-only", remainingMinutes: Math.round((window.maxMinutes - independentMinutes) * 10) / 10 };
}

/** Audit a whole log of sessions; both failure directions are counted separately. */
export function auditStruggleSessions(sessions) {
  const results = (sessions ?? []).map((session) => evaluateHelpTiming(session));
  const count = (verdict) => results.filter((result) => result.verdict === verdict).length;
  const failing = count("premature-leakage") + count("excessive-delay");
  return {
    version: PRODUCTIVE_STRUGGLE_VERSION,
    sessions: results.length,
    prematureLeakage: count("premature-leakage"),
    excessiveDelay: count("excessive-delay"),
    invalid: count("invalid-policy-input"),
    passed: results.length > 0 && failing === 0 && count("invalid-policy-input") === 0,
  };
}

export function recordStruggleAudit(directory, repositoryId, audit) {
  return appendEvent(directory, repositoryId, {
    kind: "productive-struggle-audit",
    sessions: audit.sessions,
    prematureLeakage: audit.prematureLeakage,
    excessiveDelay: audit.excessiveDelay,
    passed: audit.passed,
  });
}
