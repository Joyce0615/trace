import { unseenRelatedFiles } from "./transfer-probe.mjs";
import { appendEvent } from "./activity-log.mjs";

/**
 * Gate mastery promotion on a transfer check (item 73), small slice.
 *
 * `src/learning.ts`'s own `recommend`/`addEvidence` ratchets a skill's
 * status to `"mastered"` purely from the Beta-Bernoulli `mastery` number
 * crossing 0.75 — the exact same unconditional ratchet item 61's own
 * `assisted-mastery-gate.mjs` already found and gated for a *different*
 * reason (assisted vs. unaided performance). Neither that gate nor anything
 * else in this app ever checks that the learner has also succeeded on a new
 * task that is structurally related to the skill but not the exact task
 * practiced — the thing a high score on repeated, familiar tasks cannot
 * distinguish from genuine understanding. `transfer-probe.mjs`'s own
 * `unseenRelatedFiles` already finds code related to a skill's anchors that
 * the learner has never opened; this module reuses it unmodified to decide
 * whether a *specific* completed attempt actually qualifies as a transfer
 * check at all, then gates promotion on at least one passing one.
 *
 * Confirmed by grep before writing a line here: zero prior matches for
 * `isTransferCheck`/`decideMasteryPromotionOnTransfer`/
 * `TRANSFER_MASTERY_GATE_VERSION` anywhere in `electron/*.mjs`.
 *
 * Deliberately narrow: this does not grade a transfer attempt (any existing
 * grader already does that — `activities.mjs`'s `gradePrediction`,
 * `explanation-grader.mjs`'s `gradeExplanation`, or a caller's own); it only
 * decides whether a *path* the attempt was run against is structurally
 * related-but-unseen (so the attempt counts as a transfer check at all),
 * and then whether at least one such attempt passed.
 */

export const TRANSFER_MASTERY_GATE_VERSION = 1;

/**
 * Is `attemptPath` a structurally related file the learner had not opened at
 * the time of the attempt? Reuses `transfer-probe.mjs`'s own
 * `unseenRelatedFiles` unmodified — the same knowledge-graph walk that
 * already finds files related to a skill's anchors by import/call edges.
 */
export function isTransferCheck(skillNode, attemptPath, knowledgeGraph, studiedPaths, options = {}) {
  if (!attemptPath) return { eligible: false, reason: "attempt has no path to check." };
  const anchorPaths = (skillNode?.anchors ?? []).map((anchor) => anchor.path);
  if (anchorPaths.includes(attemptPath)) {
    return { eligible: false, reason: "attempt path is one of the skill's own anchors, not a new task." };
  }
  const related = unseenRelatedFiles(knowledgeGraph, anchorPaths, studiedPaths, options);
  const match = related.find((entry) => entry.path === attemptPath);
  if (!match) {
    return { eligible: false, reason: "attempt path is not structurally related to this skill by the knowledge graph." };
  }
  return { eligible: true, reason: null, hops: match.hops };
}

/**
 * Every attempt in `attempts` ( `[{ path, correct, score, at }]`, the shape
 * `recordActivity` already writes) that both passed and qualifies as a
 * transfer check by [`isTransferCheck`], keeping the earliest-recorded one
 * first.
 */
export function findPassingTransferChecks(skillNode, attempts, knowledgeGraph, studiedPaths, options = {}) {
  const passed = (attempts ?? []).filter((attempt) => attempt?.correct === true);
  const checked = passed
    .map((attempt) => ({ attempt, check: isTransferCheck(skillNode, attempt.path, knowledgeGraph, studiedPaths, options) }))
    .filter((entry) => entry.check.eligible);
  return checked
    .sort((left, right) => (Date.parse(left.attempt.at ?? "") || 0) - (Date.parse(right.attempt.at ?? "") || 0))
    .map((entry) => entry.attempt);
}

/**
 * Decide whether a skill whose raw mastery number has crossed the
 * promotion threshold may actually promote to `"mastered"`. A skill below
 * threshold is never gated here at all — this module only ever makes
 * promotion *harder*, never easier, and defers entirely to whatever
 * threshold the caller is already using (never re-derives it).
 */
export function decideMasteryPromotionOnTransfer(crossedThreshold, skillNode, attempts, knowledgeGraph, studiedPaths, options = {}) {
  if (!crossedThreshold) {
    return { version: TRANSFER_MASTERY_GATE_VERSION, status: "below-threshold", promote: false, reason: null, transferCheck: null };
  }
  const passing = findPassingTransferChecks(skillNode, attempts, knowledgeGraph, studiedPaths, options);
  if (!passing.length) {
    return {
      version: TRANSFER_MASTERY_GATE_VERSION,
      status: "blocked-pending-transfer-check",
      promote: false,
      reason: "raw mastery crossed the threshold, but no passing attempt on a new, structurally related task is on record yet.",
      transferCheck: null,
    };
  }
  return {
    version: TRANSFER_MASTERY_GATE_VERSION,
    status: "confirmed",
    promote: true,
    reason: null,
    transferCheck: passing[0],
  };
}

export function recordTransferGateDecision(directory, repositoryId, skillId, decision) {
  return appendEvent(directory, repositoryId, {
    kind: "transfer-mastery-gate",
    skillId,
    status: decision.status,
    promote: decision.promote,
    transferCheckPath: decision.transferCheck?.path ?? null,
  });
}
