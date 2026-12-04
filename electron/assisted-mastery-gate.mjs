import { appendEvent } from "./activity-log.mjs";
import { MIN_SAMPLE, rate } from "./analytics.mjs";

/**
 * Separate assisted performance from unaided mastery promotion (item 61).
 *
 * `src/learning.ts`'s own `recommend`/`addEvidence` ratchet a skill's
 * `status` to `"mastered"` the moment its Beta-Bernoulli `mastery` number
 * crosses 0.75 — but every evidence item that can push it there
 * (`quiz`/`practice`/`review`/`diagnostic`/`lesson`) is accepted without
 * ever asking whether the learner solved the task with a tutor's hints,
 * retrieval answers, or executed tool output available, or completely
 * alone. `scaffold-fading-probe.mjs` (item 55, this cycle) already
 * verifies assistance was withdrawn and compares planning/debugging/
 * explanation against a scaffolded baseline — but it is a standalone
 * probe a caller must choose to run; nothing *requires* a matched AI-off
 * attempt before the ratchet fires, and nothing labels a mastery record
 * that only ever saw assisted attempts as anything other than
 * `"mastered"`, identical to a record built entirely unaided. Confirmed
 * by grep before writing a line here: zero prior matches for
 * `matchedAssessment`/`unaidedMasteryPromotion`/`provisionalMastery`/
 * `assistedOnly`/`promotionDecision`-as-a-mastery-gate anywhere in
 * `electron/*.mjs`.
 *
 * What this module adds, reusing everything it can rather than
 * re-deriving it:
 *
 *   - [`classifyAttemptModality`] names one of three modalities for a
 *     single graded attempt — `"unaided"` (no assistance channel used at
 *     all), `"assisted"` (at least one of hints/retrieval/tool-execution
 *     was used), or `"indeterminate"` (the caller declared nothing) —
 *     read from the exact same three named channels
 *     `scaffold-fading-probe.mjs`'s own `ASSISTANCE_CHANNELS`
 *     (`"hints"`/`"retrieval"`/`"toolExecution"`) already checks, via its
 *     own `verifyAssistanceWithdrawn` (reused unmodified rather than a
 *     second parallel usage check).
 *   - [`findMatchedUnaidedAttempt`] looks for a *different* attempt on the
 *     identical skill, graded `"unaided"`, at or after the assisted
 *     attempt's own evidence item, from the same evidence history the
 *     mastery record already carries — a "matched" assessment means the
 *     same skill, not merely any unaided activity anywhere in the
 *     learner's history.
 *   - [`decidePromotionEligibility`] is the actual gate the item asks
 *     for: an attempt classified `"assisted"` with no matched unaided
 *     attempt on record is refused promotion outright
 *     (`"blocked-pending-unaided-assessment"`); an `"unaided"` attempt, or
 *     an `"assisted"` attempt with a matched unaided pass, is allowed
 *     through, but an assisted-only history is labeled
 *     `"provisional"` even when allowed, never silently treated as the
 *     same status an unaided pass earns (`"confirmed"`) — this is the
 *     item's own "label assisted-only success provisional rather than
 *     treating completion as learning" instruction, enforced as a
 *     distinct status value, not a comment.
 *   - [`summarizeModalityHistory`] reports how much of a skill's own
 *     evidence trail was assisted vs. unaided vs. indeterminate, reusing
 *     `analytics.mjs`'s own `rate()` (unmodified) so a thin history
 *     honestly abstains (`insufficient-evidence`) below `MIN_SAMPLE`
 *     rather than reporting a ratio computed from too few attempts.
 *   - [`recordPromotionDecision`] preserves every decision through
 *     `activity-log.mjs`'s own `appendEvent` (unmodified) — the same
 *     append-only, main-process-owned log every other graded activity in
 *     this app already writes to, so a promotion decision is itself
 *     auditable evidence, not a silent side effect.
 *
 * Nothing here re-derives `calibrateSkill`'s Beta-Bernoulli posterior or
 * `recommend`'s own locked/available/recommended/mastered status
 * machinery; this module answers one additional, narrower question —
 * "has this specific mastery claim actually been confirmed unaided?" —
 * layered in front of that existing ratchet, for a caller to consult
 * before trusting a `"mastered"` label the way the item's own text asks.
 */

export const ASSISTED_MASTERY_GATE_VERSION = 1;

/** The three assistance channels this gate checks, matching item 55's own set and order. */
export const ASSISTANCE_CHANNELS = ["hints", "retrieval", "toolExecution"];

export const Modality = Object.freeze({
  UNAIDED: "unaided",
  ASSISTED: "assisted",
  INDETERMINATE: "indeterminate",
});

export const PromotionStatus = Object.freeze({
  CONFIRMED: "confirmed",
  PROVISIONAL: "provisional",
  BLOCKED: "blocked-pending-unaided-assessment",
});

/**
 * Classify one attempt's modality from real usage counts on the three
 * named assistance channels — never a caller-trusted "I worked alone"
 * flag. `assistanceUsed` with no declared channels at all (every value
 * `undefined`) is honestly `"indeterminate"`, not assumed unaided: a
 * caller that never recorded usage has not proven the attempt was
 * unaided, it has simply not said.
 */
export function classifyAttemptModality(assistanceUsed) {
  if (assistanceUsed == null || typeof assistanceUsed !== "object") {
    return { version: ASSISTED_MASTERY_GATE_VERSION, modality: Modality.INDETERMINATE, channelsUsed: [] };
  }
  const declared = ASSISTANCE_CHANNELS.filter((channel) => assistanceUsed[channel] !== undefined);
  if (declared.length === 0) {
    return { version: ASSISTED_MASTERY_GATE_VERSION, modality: Modality.INDETERMINATE, channelsUsed: [] };
  }
  const channelsUsed = ASSISTANCE_CHANNELS.filter((channel) => Number(assistanceUsed[channel] ?? 0) > 0);
  return {
    version: ASSISTED_MASTERY_GATE_VERSION,
    modality: channelsUsed.length ? Modality.ASSISTED : Modality.UNAIDED,
    channelsUsed,
  };
}

/**
 * Does `skillId`'s own evidence history contain a *different* attempt,
 * classified unaided, that passed (`strength` at or above
 * `passThreshold`), at or after `sinceEvidenceId`'s own position in the
 * list (so a matched assessment answers "has this been confirmed
 * unaided since the assisted attempt", not "was there ever, long ago,
 * one unaided pass before assistance started")? Each evidence item is
 * expected to carry its own `assistanceUsed` object (a caller-declared
 * field this module reads, never one `calibrateSkill`'s evidence shape
 * requires elsewhere) so an attempt's modality travels with the record
 * that produced it.
 */
export function findMatchedUnaidedAttempt(evidence, skillId, sinceEvidenceId = null, passThreshold = 0.6) {
  const trail = (evidence ?? []).filter((item) => item.skillId === skillId || skillId == null);
  const sinceIndex = sinceEvidenceId ? trail.findIndex((item) => item.id === sinceEvidenceId) : -1;
  const candidates = sinceIndex >= 0 ? trail.slice(sinceIndex) : trail;
  const match = candidates.find((item) => {
    if (item.id === sinceEvidenceId) return false;
    const classification = classifyAttemptModality(item.assistanceUsed);
    return classification.modality === Modality.UNAIDED && Number(item.strength ?? 0) >= passThreshold;
  });
  return match ? { found: true, evidenceId: match.id, strength: match.strength } : { found: false, evidenceId: null, strength: null };
}

/**
 * The promotion gate itself. Given one attempt's own `assistanceUsed`
 * declaration and the skill's full evidence history (to search for a
 * matched unaided pass), decide whether this attempt may count toward
 * mastery promotion, and under which status label.
 *
 *   - `"unaided"` modality: always `confirmed` — nothing to match against,
 *     the attempt itself is the unaided evidence.
 *   - `"assisted"` modality with a matched unaided pass found: `confirmed`
 *     — the assisted attempt is corroborated by independent unaided
 *     evidence on the same skill.
 *   - `"assisted"` modality with no matched unaided pass: `blocked` — the
 *     item's own instruction ("require a matched AI-off assessment
 *     before mastery promotion") is enforced here, not merely labeled
 *     provisional and let through.
 *   - `"indeterminate"` modality: `provisional` — the caller declared
 *     nothing about assistance, so this is neither a confirmed unaided
 *     pass nor a confirmed-by-matching assisted one; it is allowed to
 *     count (an attempt graded elsewhere already passed) but is marked
 *     so a reviewer can see the assistance question was never answered.
 */
export function decidePromotionEligibility(assistanceUsed, evidence, skillId, sinceEvidenceId = null) {
  const classification = classifyAttemptModality(assistanceUsed);
  if (classification.modality === Modality.UNAIDED) {
    return { version: ASSISTED_MASTERY_GATE_VERSION, status: PromotionStatus.CONFIRMED, modality: classification.modality, reason: "attempt was unaided", matchedUnaided: null };
  }
  if (classification.modality === Modality.INDETERMINATE) {
    return { version: ASSISTED_MASTERY_GATE_VERSION, status: PromotionStatus.PROVISIONAL, modality: classification.modality, reason: "assistance usage was never declared for this attempt", matchedUnaided: null };
  }
  const matched = findMatchedUnaidedAttempt(evidence, skillId, sinceEvidenceId);
  if (matched.found) {
    return { version: ASSISTED_MASTERY_GATE_VERSION, status: PromotionStatus.CONFIRMED, modality: classification.modality, reason: `corroborated by a matched unaided pass (evidence ${matched.evidenceId})`, matchedUnaided: matched };
  }
  return {
    version: ASSISTED_MASTERY_GATE_VERSION,
    status: PromotionStatus.BLOCKED,
    modality: classification.modality,
    reason: `assisted via ${classification.channelsUsed.join(", ")}, with no matched unaided assessment on record`,
    matchedUnaided: matched,
  };
}

/**
 * How much of a skill's own recorded evidence trail is assisted, unaided,
 * or indeterminate — reusing `analytics.mjs`'s own `rate()` so a thin
 * history honestly reports `insufficient-evidence` rather than a ratio
 * computed from too few attempts to mean anything.
 */
export function summarizeModalityHistory(evidence, skillId, minimum = MIN_SAMPLE) {
  const trail = (evidence ?? []).filter((item) => item.skillId === skillId || skillId == null);
  const classifications = trail.map((item) => classifyAttemptModality(item.assistanceUsed).modality);
  const total = classifications.length;
  const unaidedCount = classifications.filter((modality) => modality === Modality.UNAIDED).length;
  const assistedCount = classifications.filter((modality) => modality === Modality.ASSISTED).length;
  const indeterminateCount = classifications.filter((modality) => modality === Modality.INDETERMINATE).length;
  return {
    version: ASSISTED_MASTERY_GATE_VERSION,
    skillId,
    total,
    unaidedCount,
    assistedCount,
    indeterminateCount,
    unaidedRate: rate(unaidedCount, total, minimum),
  };
}

/**
 * Preserve a promotion decision through `activity-log.mjs`'s own
 * `appendEvent` (unmodified) — the same append-only, main-process-owned
 * log every other graded activity in this app already writes to, so a
 * promotion decision is itself auditable rather than a silent side
 * effect of whatever the caller did with the returned status.
 */
export function recordPromotionDecision(directory, repositoryId, skillId, decision) {
  return appendEvent(directory, repositoryId, { kind: "mastery-promotion-decision", skillId, status: decision.status, modality: decision.modality, reason: decision.reason });
}

/** Human-readable rendering for review tooling. */
export function renderPromotionDecision(skillId, decision) {
  const lines = [`Mastery promotion for '${skillId}': ${decision.status}`];
  lines.push(`  modality=${decision.modality}; ${decision.reason}`);
  if (decision.status === PromotionStatus.BLOCKED) {
    lines.push("  A matched AI-off assessment is required before this skill may be promoted to mastered.");
  } else if (decision.status === PromotionStatus.PROVISIONAL) {
    lines.push("  Marked provisional: completion is not yet confirmed as learning.");
  }
  return lines.join("\n");
}
