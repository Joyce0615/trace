import { appendEvent } from "./activity-log.mjs";

/**
 * Help-escalation ladder (item 75), small slice.
 *
 * `answer-guard.mjs`'s own `buildScaffold`/`nextHintRung` already ladder a
 * task's *hints* one at a time, but by that module's own stated design
 * every rung stops short of the actual answer — `buildScaffold`'s own
 * invariant drops any rung that would spell it out, so there is no path
 * through it to a full solution at all. This item asks for the opposite
 * shape: a sequence that *does* end at a full solution, but only after a
 * learner has actually gone through three cheaper stages first — hint,
 * concept, partial code — each one requested explicitly and in order, never
 * skipped and never auto-advanced.
 *
 * Confirmed by grep before writing a line here: zero prior matches for
 * `HELP_ESCALATION_STAGES`/`requestNextHelpStage`/`fullSolutionUnlocked`
 * anywhere in `electron/*.mjs`.
 *
 * This module carries no hint text of its own — `content` for each stage is
 * supplied by the caller (e.g. `buildScaffold`'s own rungs for the
 * hint/concept stages, and the caller's own prepared partial-code/full
 * snippet) — it only enforces the *order* and *explicitness* of escalation:
 * a learner may not request `"full-solution"` without first explicitly
 * requesting `"hint"`, then `"concept"`, then `"partial-code"`, each one
 * returned once.
 */

export const HELP_ESCALATION_VERSION = 1;

/** The four stages this item names, in the item's own stated order. */
export const HELP_ESCALATION_STAGES = ["hint", "concept", "partial-code", "full-solution"];

/**
 * Which stages have already been requested, in order. `requested` is the
 * caller's own ordered log of stage ids already released for this task.
 */
export function escalationState(requested = []) {
  const takenSet = new Set();
  const inOrder = [];
  for (const stage of requested) {
    if (HELP_ESCALATION_STAGES.includes(stage) && !takenSet.has(stage)) {
      takenSet.add(stage);
      inOrder.push(stage);
    }
  }
  const nextIndex = HELP_ESCALATION_STAGES.findIndex((stage) => !takenSet.has(stage));
  return {
    version: HELP_ESCALATION_VERSION,
    taken: inOrder,
    next: nextIndex === -1 ? null : HELP_ESCALATION_STAGES[nextIndex],
    complete: nextIndex === -1,
  };
}

/**
 * Decide whether `requestedStage` may be released right now, given what has
 * already been requested. A stage may only be requested once every earlier
 * stage in `HELP_ESCALATION_STAGES` has already been released — a learner
 * cannot jump straight to `"full-solution"`, or even to `"partial-code"`
 * without having first taken `"concept"`.
 */
export function requestNextHelpStage(requested, requestedStage) {
  if (!HELP_ESCALATION_STAGES.includes(requestedStage)) {
    return { version: HELP_ESCALATION_VERSION, allowed: false, reason: `unknown help stage '${requestedStage}'` };
  }
  const state = escalationState(requested);
  if (state.taken.includes(requestedStage)) {
    return { version: HELP_ESCALATION_VERSION, allowed: false, reason: `'${requestedStage}' was already released; a stage is only released once.` };
  }
  if (state.next !== requestedStage) {
    return {
      version: HELP_ESCALATION_VERSION,
      allowed: false,
      reason: `'${requestedStage}' is not next; the next available stage is '${state.next}'. Earlier stages must be requested first.`,
    };
  }
  return { version: HELP_ESCALATION_VERSION, allowed: true, reason: null, stage: requestedStage };
}

/** Is a full solution unlocked, i.e. every earlier stage was already taken? */
export function fullSolutionUnlocked(requested) {
  const state = escalationState(requested);
  const earlierStages = HELP_ESCALATION_STAGES.filter((stage) => stage !== "full-solution");
  return earlierStages.every((stage) => state.taken.includes(stage));
}

export function recordHelpEscalation(directory, repositoryId, taskId, decision) {
  return appendEvent(directory, repositoryId, {
    kind: "help-escalation",
    taskId,
    stage: decision.stage ?? null,
    allowed: decision.allowed,
  });
}
