import { isNamedFunction, mentionedSymbols } from "./explanation-grader.mjs";
import { sampleSymbols } from "./evaluation.mjs";
import { appendEvent } from "./activity-log.mjs";

/**
 * Code authorship and ownership checkpoints (item 62).
 *
 * `git-history.mjs`'s own `ownership`/`ownershipFor` already name *who
 * committed* a file or module — a repository-level authorship share with a
 * bus factor. That answers a completely different question from the one
 * this item asks: not "who committed this code historically", but "does
 * *this learner* actually understand the code sitting in their own
 * learner state right now, or did it arrive there (via a tutor's finished
 * patch, a pasted snippet, a generated scaffold) without anyone ever
 * checking?" Confirmed by grep before writing a line here: zero prior
 * matches for `authoredCode`/`ownershipClaim`/`unexplainedCode`/
 * `OwnershipLabel`/`reconstructionTask`/`routeToReconstruction` anywhere in
 * `electron/*.mjs`, `src/*.ts`, or `tests/*.mjs`.
 *
 * What this module adds, reusing everything it can rather than
 * re-deriving it:
 *
 *   - [`classifyOwnershipClaim`] validates the three-way self-report the
 *     item asks for — a learner marks each symbol they touched as
 *     `"authored"` (wrote it themselves), `"understood"` (did not write it,
 *     but can explain it), or `"unexplained"` (neither) — rejecting any
 *     other label and any claim for a symbol the repository's own index
 *     does not actually contain, so a claim cannot be made about code that
 *     does not exist.
 *   - [`sampleClaimsForVerification`] decides *which* claims get checked.
 *     Checking every claim every time does not scale and is not what the
 *     item asks for ("sample explanation or modification"); this reuses
 *     `evaluation.mjs`'s own `sampleSymbols`-style deterministic stride
 *     sampling (the identical rule, applied here to a learner's own claimed
 *     symbols instead of the repository's gold symbol set) so the same run
 *     over the same claim set always samples the same claims, and every
 *     `"unexplained"` claim is always sampled (nothing with a self-admitted
 *     gap is allowed to go unchecked by sampling luck).
 *   - [`verifyOwnershipClaim`] is the actual check: for a sampled claim, an
 *     `"unexplained"` label is never verifiable (routed to reconstruction
 *     unconditionally — that is what the label itself means), and an
 *     `"authored"` or `"understood"` claim is verified by reusing
 *     `explanation-grader.mjs`'s own `mentionedSymbols` (unmodified) to
 *     confirm the learner's explanation text actually names the claimed
 *     symbol and at least one other symbol in its own neighborhood — an
 *     explanation that never mentions the symbol it claims to explain, or
 *     mentions nothing else about how it works, does not verify the claim,
 *     however confidently it was labeled.
 *   - [`decideOwnershipCheckpoint`] routes an unverifiable claim to a
 *     reconstruction task *instead of* persisting mastery — the item's own
 *     instruction, enforced as a routing decision, not a warning a caller
 *     can ignore. A verified claim is allowed to persist mastery evidence
 *     normally.
 *   - [`buildReconstructionTask`] is the fallback task itself: given the
 *     unexplained/unverified symbol's own location, a task that asks the
 *     learner to explain or rebuild it from nothing, reusing
 *     `explanation-grader.mjs`'s own `isNamedFunction` filter (unmodified)
 *     to refuse to build a reconstruction task around a synthetic frame
 *     name no learner could sensibly be asked to reconstruct.
 *   - [`recordOwnershipCheckpoint`] preserves every checkpoint decision
 *     through `activity-log.mjs`'s own `appendEvent` (unmodified).
 *
 * Nothing here re-derives `git-history.mjs`'s commit-based ownership or
 * `explanation-grader.mjs`'s own trace-grounded grading rubric; this module
 * answers a narrower, per-claim question — "did this learner verify their
 * own stated relationship to this code" — before mastery is allowed to be
 * persisted on the strength of that claim alone.
 */

export const CODE_OWNERSHIP_CHECKPOINT_VERSION = 1;

export const OWNERSHIP_LABELS = ["authored", "understood", "unexplained"];

export const OwnershipVerdict = Object.freeze({
  VERIFIED: "verified",
  UNVERIFIED: "unverified",
  RECONSTRUCTION_REQUIRED: "reconstruction-required",
});

/**
 * Validate one ownership claim against the repository's own symbol index.
 * Rejects an unknown label and a claim for a symbol the index does not
 * contain — a learner cannot claim ownership of code that is not there.
 */
export function classifyOwnershipClaim(claim, repository) {
  const label = claim?.label;
  if (!OWNERSHIP_LABELS.includes(label)) {
    return { valid: false, reason: `unknown ownership label '${label}'`, label: null, symbol: claim?.symbol ?? null, path: claim?.path ?? null };
  }
  const known = (repository?.symbols ?? []).find((symbol) => symbol.name === claim?.symbol && symbol.path === claim?.path);
  if (!known) {
    return { valid: false, reason: `symbol '${claim?.symbol}' not found at '${claim?.path}' in this repository's index`, label, symbol: claim?.symbol ?? null, path: claim?.path ?? null };
  }
  return { valid: true, reason: null, label, symbol: known.name, path: known.path, line: known.line };
}

/**
 * Deterministic stride sample of which claims get verified this round,
 * reusing `evaluation.mjs`'s own `sampleSymbols` stride rule (same
 * `Math.floor(length / size)` step, same "return everything when the set
 * is already small enough" short-circuit) so a caller checking for drift
 * between the two sampling rules finds none. Every `"unexplained"` claim
 * is always included regardless of the stride, since a self-admitted gap
 * must never be skipped by sampling luck.
 */
export function sampleClaimsForVerification(claims, size = 5) {
  const list = claims ?? [];
  const forcedUnexplained = list.filter((claim) => claim.label === "unexplained");
  const remaining = list.filter((claim) => claim.label !== "unexplained");
  const strided = sampleSymbols({ symbols: remaining.map((claim) => ({ name: claim.symbol, path: claim.path })) }, size).map(
    (entry) => remaining.find((claim) => claim.symbol === entry.name && claim.path === entry.path),
  );
  const combined = [...forcedUnexplained, ...strided.filter(Boolean)];
  // De-duplicate by path#symbol while preserving first-seen order.
  const seen = new Set();
  return combined.filter((claim) => {
    const key = `${claim.path}#${claim.symbol}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Verify one sampled claim. `"unexplained"` is never verifiable by
 * construction — the label itself is the admission. `"authored"` and
 * `"understood"` are verified identically: the learner's explanation text
 * must actually name the claimed symbol (via `explanation-grader.mjs`'s own
 * `mentionedSymbols`, unmodified) and at least one other symbol from the
 * same file's neighborhood, so a one-line non-answer ("I wrote this") does
 * not pass as a verified explanation.
 */
export function verifyOwnershipClaim(claim, explanationText, repository) {
  if (claim.label === "unexplained") {
    return { verdict: OwnershipVerdict.RECONSTRUCTION_REQUIRED, reason: "claim was self-labeled unexplained", mentionedOwnSymbol: false, mentionedOther: false };
  }
  const neighborhood = (repository?.symbols ?? []).filter((symbol) => symbol.path === claim.path).map((symbol) => symbol.name);
  const known = new Set(neighborhood);
  const mentions = mentionedSymbols(explanationText, known).map((item) => item.name);
  const mentionedOwnSymbol = mentions.includes(claim.symbol);
  const mentionedOther = mentions.some((name) => name !== claim.symbol);
  if (mentionedOwnSymbol && mentionedOther) {
    return { verdict: OwnershipVerdict.VERIFIED, reason: `explanation named '${claim.symbol}' and its neighborhood`, mentionedOwnSymbol, mentionedOther };
  }
  return {
    verdict: OwnershipVerdict.RECONSTRUCTION_REQUIRED,
    reason: mentionedOwnSymbol ? "explanation never named any other symbol in the neighborhood" : `explanation never named '${claim.symbol}'`,
    mentionedOwnSymbol,
    mentionedOther,
  };
}

/**
 * The actual checkpoint: route an unverifiable claim to a reconstruction
 * task instead of persisting mastery; let a verified claim (or a claim that
 * was never sampled this round, which is neither confirmed nor refused)
 * persist mastery evidence normally.
 */
export function decideOwnershipCheckpoint(claim, verification) {
  if (!verification) {
    return { route: "persist-mastery", reason: "claim was not sampled for verification this round", verdict: null };
  }
  if (verification.verdict === OwnershipVerdict.VERIFIED) {
    return { route: "persist-mastery", reason: verification.reason, verdict: verification.verdict };
  }
  return { route: "reconstruction-task", reason: verification.reason, verdict: verification.verdict };
}

/**
 * The fallback task for an unverified or unexplained claim: explain or
 * rebuild the symbol from nothing. Refuses to build a task around a
 * synthetic frame name (reusing `explanation-grader.mjs`'s own
 * `isNamedFunction`, unmodified) that no learner could sensibly be asked
 * to reconstruct.
 */
export function buildReconstructionTask(claim) {
  if (!isNamedFunction(claim.symbol)) {
    return { available: false, version: CODE_OWNERSHIP_CHECKPOINT_VERSION, reason: `'${claim.symbol}' is a synthetic frame name, not something a learner can be asked to reconstruct` };
  }
  return {
    available: true,
    version: CODE_OWNERSHIP_CHECKPOINT_VERSION,
    id: `reconstruct-${claim.path}#${claim.symbol}`,
    anchor: { path: claim.path, line: claim.line ?? null, symbol: claim.symbol },
    prompt: `Without looking at the current code, explain what '${claim.symbol}' in ${claim.path} does, or rewrite it from scratch so it does the same thing. This claim could not be verified from your own explanation, so it is routed here instead of being counted toward mastery.`,
  };
}

/** Preserve a checkpoint decision through the real append-only activity log. */
export function recordOwnershipCheckpoint(directory, repositoryId, claim, verification, decision) {
  return appendEvent(directory, repositoryId, {
    kind: "code-ownership-checkpoint",
    path: claim.path,
    symbol: claim.symbol,
    label: claim.label,
    verdict: verification?.verdict ?? null,
    route: decision.route,
    reason: decision.reason,
  });
}

/** Human-readable rendering for review tooling. */
export function renderOwnershipCheckpoint(claim, decision) {
  const lines = [`Ownership checkpoint for '${claim.symbol}' (${claim.path}): ${decision.route}`];
  lines.push(`  label=${claim.label}; ${decision.reason}`);
  if (decision.route === "reconstruction-task") {
    lines.push("  Mastery is not persisted from this claim; a reconstruction task is required instead.");
  }
  return lines.join("\n");
}
