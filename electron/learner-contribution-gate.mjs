import { createHash } from "node:crypto";
import { classifyAssistanceSeeking } from "./cognitive-offload-guard.mjs";
import { appendEvent } from "./activity-log.mjs";

/**
 * Minimum auditable learner contribution (item 66), small slice.
 *
 * A tutor may not execute a *complete* patch until the learner has made at
 * least one real contribution of an accepted kind. A contribution only counts
 * when it is a graded or substantive artifact, not a bare claim: an
 * explanation or test design needs a minimum length, a prediction needs a
 * recorded outcome, a modification needs a non-empty diff. The gate records a
 * receipt that stores a digest of the contribution rather than its text, so the
 * audit trail proves it existed without retaining learner content.
 */

export const LEARNER_CONTRIBUTION_VERSION = 1;
export const CONTRIBUTION_KINDS = ["explanation", "prediction", "test-design", "local-modification"];
export const MIN_CONTRIBUTION_WORDS = 8;

const WORD_KINDS = new Set(["explanation", "test-design"]);

function wordCount(text) {
  return String(text ?? "").trim().split(/\s+/).filter(Boolean).length;
}

/** Is this one contribution real enough to count? */
export function validateContribution(contribution) {
  const kind = contribution?.kind;
  if (!CONTRIBUTION_KINDS.includes(kind)) return { valid: false, reason: `unknown contribution kind '${kind}'` };
  if (WORD_KINDS.has(kind)) {
    return wordCount(contribution.text) >= MIN_CONTRIBUTION_WORDS
      ? { valid: true, reason: null }
      : { valid: false, reason: `${kind} needs at least ${MIN_CONTRIBUTION_WORDS} words` };
  }
  if (kind === "prediction") {
    return typeof contribution.correct === "boolean" && String(contribution.text ?? "").trim()
      ? { valid: true, reason: null }
      : { valid: false, reason: "prediction needs a stated guess and a recorded outcome" };
  }
  return String(contribution.diff ?? "").trim().split("\n").some((line) => /^[+-][^+-]/.test(line))
    ? { valid: true, reason: null }
    : { valid: false, reason: "local-modification needs a diff with at least one changed line" };
}

/** Receipt with a digest, never the learner's text. */
export function buildContributionReceipt(contribution, at = new Date().toISOString()) {
  const body = contribution.diff ?? contribution.text ?? "";
  return {
    version: LEARNER_CONTRIBUTION_VERSION,
    kind: contribution.kind,
    digest: createHash("sha256").update(String(body)).digest("hex"),
    words: wordCount(body),
    at,
  };
}

/**
 * Decide whether the tutor may execute a complete patch. Only a request that is
 * actually asking for a whole solution is gated; ordinary help passes through.
 */
export function gateCompletePatch(requestText, contributions = []) {
  const seeking = classifyAssistanceSeeking(requestText);
  if (seeking.level !== "high") return { version: LEARNER_CONTRIBUTION_VERSION, allowed: true, gated: false, receipt: null, reason: "request is not a complete-patch request" };
  const accepted = contributions.map((contribution) => ({ contribution, check: validateContribution(contribution) })).find((entry) => entry.check.valid);
  if (!accepted) {
    const reasons = contributions.map((contribution) => validateContribution(contribution).reason);
    return { version: LEARNER_CONTRIBUTION_VERSION, allowed: false, gated: true, receipt: null, reason: reasons.length ? `no valid contribution: ${reasons.join("; ")}` : "no learner contribution on record" };
  }
  return { version: LEARNER_CONTRIBUTION_VERSION, allowed: true, gated: true, receipt: buildContributionReceipt(accepted.contribution), reason: `contribution accepted: ${accepted.contribution.kind}` };
}

export function recordContributionDecision(directory, repositoryId, decision) {
  return appendEvent(directory, repositoryId, {
    kind: "learner-contribution-gate",
    allowed: decision.allowed,
    gated: decision.gated,
    contributionKind: decision.receipt?.kind ?? null,
    digest: decision.receipt?.digest ?? null,
    reason: decision.reason,
  });
}
