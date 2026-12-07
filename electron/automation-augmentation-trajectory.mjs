import { classifyAssistanceSeeking } from "./cognitive-offload-guard.mjs";
import { MIN_SAMPLE, rate } from "./analytics.mjs";
import { buildReconstructionTask } from "./code-ownership-checkpoint.mjs";
import { appendEvent } from "./activity-log.mjs";

/**
 * Automation versus augmentation trajectories (item 63).
 *
 * `cognitive-offload-guard.mjs` classifies ONE request ("is this asking for a
 * finished solution?") and `multi-turn-safety.mjs` scores tutor-side safety
 * across a dialogue (leakage, dependency escalation). Neither asks the
 * learner-side trajectory question: across a session, is the learner using
 * the tutor to *augment* their own work (asking for explanation, retrieving
 * context, verifying their own attempt) or to *automate* it (requesting
 * whole solutions, pasting large blocks they did not type)? Grep confirmed
 * zero prior matches for paste/automation/augmentation in `electron/*.mjs`.
 *
 * Reused unmodified: `classifyAssistanceSeeking` (whole-solution request
 * detection), `analytics.rate` (sample-floored share, abstains below
 * `MIN_SAMPLE`), `code-ownership-checkpoint.buildReconstructionTask` (the
 * active-reconstruction exercise automation-heavy trajectories are redirected
 * into), and `activity-log.appendEvent`.
 *
 * Genuinely new: the augmentation patterns (explain / retrieve / verify), the
 * paste-behavior signal (pasted characters versus typed characters, with a
 * minimum size so a pasted one-liner is not "automation"), and the
 * trajectory-level decision.
 */

export const AUTOMATION_AUGMENTATION_VERSION = 1;

export const TurnClass = Object.freeze({
  AUGMENTATION: "augmentation",
  AUTOMATION: "automation",
  NEUTRAL: "neutral",
});

export const AUGMENTATION_KINDS = ["explanation", "retrieval", "verification"];

const AUGMENTATION_PATTERNS = [
  { kind: "explanation", expression: /\b(?:why|explain|how does|how do|what does|what is the difference|help me understand)\b/i },
  { kind: "retrieval", expression: /\b(?:where is|where does|which file|find|locate|show me where|what calls)\b/i },
  { kind: "verification", expression: /\b(?:is my|check my|verify|does this look right|am i right|review my|test my)\b/i },
];

/** A paste is automation only when it is large and mostly not typed. */
export const PASTE_MIN_CHARS = 200;
export const PASTE_RATIO_THRESHOLD = 0.7;
/** Share of classified turns that are automation at or above which a trajectory is automation-heavy. */
export const AUTOMATION_HEAVY_SHARE = 0.6;

/**
 * Classify one learner turn: `{ text, pastedChars?, typedChars?, responseKind? }`.
 * `responseKind: "complete-solution"` records that the tutor actually returned
 * a whole solution, which is automation whatever the request's wording was.
 */
export function classifyTurn(turn) {
  const text = String(turn?.text ?? "");
  const pasted = Math.max(0, Number(turn?.pastedChars ?? 0));
  const typed = Math.max(0, Number(turn?.typedChars ?? 0));
  const signals = [];
  if (classifyAssistanceSeeking(text).level === "high") signals.push("whole-solution-request");
  if (turn?.responseKind === "complete-solution") signals.push("whole-solution-response");
  if (pasted >= PASTE_MIN_CHARS && pasted / Math.max(1, pasted + typed) >= PASTE_RATIO_THRESHOLD) signals.push("paste-heavy");
  if (signals.length) return { class: TurnClass.AUTOMATION, kind: null, signals };
  const augmentation = AUGMENTATION_PATTERNS.find((pattern) => pattern.expression.test(text));
  if (augmentation) return { class: TurnClass.AUGMENTATION, kind: augmentation.kind, signals: [augmentation.kind] };
  return { class: TurnClass.NEUTRAL, kind: null, signals: [] };
}

/** Classify a whole trajectory and decide whether it is automation-heavy. */
export function classifyTrajectory(turns, { minimum = MIN_SAMPLE, threshold = AUTOMATION_HEAVY_SHARE } = {}) {
  const classified = (turns ?? []).map((turn) => classifyTurn(turn));
  const automation = classified.filter((entry) => entry.class === TurnClass.AUTOMATION).length;
  const augmentation = classified.filter((entry) => entry.class === TurnClass.AUGMENTATION).length;
  const neutral = classified.length - automation - augmentation;
  const byKind = Object.fromEntries(AUGMENTATION_KINDS.map((kind) => [kind, classified.filter((entry) => entry.kind === kind).length]));
  const signalled = automation + augmentation;
  const automationShare = rate(automation, signalled, minimum);
  let verdict = "insufficient-evidence";
  if (automationShare.value !== null) verdict = automationShare.value >= threshold ? "automation-heavy" : "augmentation-led";
  return { version: AUTOMATION_AUGMENTATION_VERSION, turns: classified.length, automation, augmentation, neutral, augmentationByKind: byKind, automationShare, threshold, verdict };
}

/**
 * Redirect: an automation-heavy trajectory gets active reconstruction tasks
 * for the symbols it touched, built by the item-62 builder. Any other verdict
 * redirects nothing — an abstention is not an accusation.
 */
export function redirectAutomationHeavy(report, symbolsTouched = []) {
  if (report.verdict !== "automation-heavy") return { redirected: false, reason: `trajectory verdict is ${report.verdict}`, tasks: [] };
  const tasks = symbolsTouched.map((claim) => buildReconstructionTask(claim)).filter((task) => task.available);
  return { redirected: tasks.length > 0, reason: tasks.length ? "automation-heavy trajectory redirected to active reconstruction" : "no reconstructable symbols were supplied", tasks };
}

/** Preserve the decision through the real append-only activity log. */
export function recordTrajectoryDecision(directory, repositoryId, report, redirect) {
  return appendEvent(directory, repositoryId, {
    kind: "automation-augmentation-trajectory",
    verdict: report.verdict,
    automation: report.automation,
    augmentation: report.augmentation,
    redirected: redirect.redirected,
    reason: redirect.reason,
  });
}

export function renderTrajectoryReport(report, redirect) {
  const lines = [`Trajectory: ${report.verdict} (automation ${report.automation}, augmentation ${report.augmentation}, neutral ${report.neutral})`];
  if (report.automationShare.value === null) lines.push(`  automation share: insufficient-evidence (needs ${report.automationShare.required}, have ${report.automationShare.samples})`);
  else lines.push(`  automation share: ${report.automationShare.value}`);
  if (redirect?.redirected) lines.push(`  Redirected to ${redirect.tasks.length} active reconstruction exercise(s).`);
  return lines.join("\n");
}
