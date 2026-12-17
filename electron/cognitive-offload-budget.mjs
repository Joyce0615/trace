import { appendEvent } from "./activity-log.mjs";

/**
 * Cognitive-offloading budget (item 74), small slice.
 *
 * `cognitive-offload-guard.mjs`'s own `classifyAssistanceSeeking` already
 * flags a *single* request that reads like "write it for me", and
 * `gateHighAssistanceOutput` gates that one request behind a prediction or
 * explanation. Neither one looks at the *sequence*: a learner who asks for
 * five finished-code generations in a row, none of them individually
 * flagged as a complete-solution request (each one plausibly "just help me
 * with this one function"), never trips anything. This module adds exactly
 * that count: after `DEFAULT_BUDGET` consecutive code-generation events with
 * no intervening unaided task, further generation is withheld until one
 * short unaided task is completed — reusing nothing new to grade the task
 * itself (any existing grader already does that), only deciding *when* one
 * is required and resetting the count once it is.
 *
 * Confirmed by grep before writing a line here: zero prior matches for
 * `cognitiveOffloadBudget`/`requireUnaidedTask`/`accessibilityOverride` as
 * implementation identifiers anywhere in `electron/*.mjs`.
 *
 * **Accessibility override, stated as the item requires:** an override
 * never erases the budget or the requirement that an unaided task happen —
 * doing that would quietly exempt a disabled learner from the same practice
 * that protects everyone else's retention, the opposite of an
 * accommodation. What the override changes is *modality* only: a caller
 * with `accessibilityOverride: true` gets the unaided task's `modality`
 * field set to `"verbal"` instead of `"written"` (so the UI can route it to
 * a spoken, not typed, response), the same "presentation and input
 * modality, never the correctness bar" discipline
 * `accessibility-learning-experiments.mjs`'s own `pathAccommodation` already
 * states and enforces for its six accessibility paths.
 */

export const COGNITIVE_OFFLOAD_BUDGET_VERSION = 1;

/** Consecutive code-generation events allowed before an unaided task is required. */
export const DEFAULT_BUDGET = 4;

/**
 * Walk a session's event list in order and decide, after each one, whether
 * the budget is exceeded. `events` is `[{ kind: "code-generation" | "unaided-task" | ... }]`
 * — any other kind is ignored for counting purposes but does not reset it
 * (only a completed unaided task resets the count, matching the item's own
 * "require a short unaided task" remedy rather than any unrelated activity).
 */
export function trackGenerationStreak(events) {
  let streak = 0;
  let peak = 0;
  for (const event of events ?? []) {
    if (event?.kind === "code-generation") {
      streak += 1;
      peak = Math.max(peak, streak);
    } else if (event?.kind === "unaided-task" && event?.completed) {
      streak = 0;
    }
  }
  return { version: COGNITIVE_OFFLOAD_BUDGET_VERSION, streak, peak };
}

/**
 * Decide whether the *next* code-generation request may proceed, or must be
 * withheld pending a short unaided task first.
 */
export function decideGenerationBudget(events, options = {}) {
  const budget = options.budget ?? DEFAULT_BUDGET;
  const { streak } = trackGenerationStreak(events);
  const withheld = streak >= budget;
  return {
    version: COGNITIVE_OFFLOAD_BUDGET_VERSION,
    budget,
    streak,
    withheld,
    reason: withheld
      ? `${streak} code-generation requests in a row with no unaided task; one is required before another generation.`
      : null,
  };
}

/**
 * Build the short unaided task that unblocks the budget. `accessibilityOverride`
 * changes only `modality` (`"verbal"` instead of `"written"`) — never the
 * prompt's substance, never whether the task is required at all.
 */
export function buildUnaidedTask(decision, { accessibilityOverride = false } = {}) {
  if (!decision.withheld) {
    return { available: false, reason: "generation budget is not exceeded; no unaided task is required yet." };
  }
  return {
    available: true,
    version: COGNITIVE_OFFLOAD_BUDGET_VERSION,
    kind: "unaided-task",
    modality: accessibilityOverride ? "verbal" : "written",
    prompt: "Before another generated solution: in your own words (no repository, no AI), explain what the last generated code does and why.",
    minWords: accessibilityOverride ? null : 15,
  };
}

/** A completed unaided task is only real evidence once it satisfies its own modality's bar. */
export function evaluateUnaidedTaskCompletion(task, submission) {
  if (!task?.available) return { completed: false, reason: "no unaided task was offered." };
  if (task.modality === "verbal") {
    // Verbal submissions are transcribed elsewhere; presence of any non-empty
    // transcript is the bar here, never a word count the written path uses.
    return { completed: Boolean(String(submission?.transcript ?? "").trim()), reason: null };
  }
  const words = String(submission?.text ?? "").trim().split(/\s+/).filter(Boolean).length;
  return {
    completed: words >= (task.minWords ?? 0),
    reason: words >= (task.minWords ?? 0) ? null : `needs at least ${task.minWords} words, got ${words}`,
  };
}

export function recordGenerationBudgetDecision(directory, repositoryId, decision) {
  return appendEvent(directory, repositoryId, {
    kind: "cognitive-offload-budget",
    streak: decision.streak,
    budget: decision.budget,
    withheld: decision.withheld,
  });
}
