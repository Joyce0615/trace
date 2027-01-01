import { GRADED_KINDS, MIN_SAMPLE, rate } from "./analytics.mjs";
import { isNamedFunction } from "./explanation-grader.mjs";
import { MIN_COHORT_SIZE } from "./private-cohort-analytics.mjs";
import { appendEvent } from "./activity-log.mjs";

/**
 * 48-hour unaided code-recall probes (item 64), small slice.
 *
 * `analytics.mjs` already reports delayed *transfer* to a novel file. This adds
 * the narrower question: after at least 48 hours, can the learner recall a
 * symbol from a cue alone, or localize a described bug, with no repository and
 * no AI available? Immediate and delayed results are reported separately,
 * never blended. Reused unmodified: `GRADED_KINDS`/`rate`/`MIN_SAMPLE`
 * (immediate baseline and sample floor), `isNamedFunction`, `appendEvent`.
 */

export const UNAIDED_RECALL_VERSION = 1;
export const RECALL_DELAY_HOURS = 48;
export const UNAIDED_RECALL_KIND = "unaided-recall";

const HOUR_MS = 3600 * 1000;

/** Is a probe due? `completedAt` is when the lesson/quiz that taught the symbol finished. */
export function recallProbeDue(completedAt, now = new Date().toISOString(), delayHours = RECALL_DELAY_HOURS) {
  const start = Date.parse(completedAt ?? "");
  const end = Date.parse(now);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { due: false, elapsedHours: null, reason: "missing or invalid timestamp" };
  const elapsedHours = (end - start) / HOUR_MS;
  return elapsedHours >= delayHours
    ? { due: true, elapsedHours: Math.round(elapsedHours * 10) / 10, reason: null }
    : { due: false, elapsedHours: Math.round(elapsedHours * 10) / 10, reason: `only ${Math.floor(elapsedHours)}h elapsed of ${delayHours}h` };
}

/** Both tasks run with no repository and no AI; that is a property of the task, checked by the caller's UI. */
const UNAIDED_CONDITIONS = Object.freeze({ repositoryAccess: false, aiAccess: false });

/** Cued recall: the cue is the file path and parameter count only, never the body or the answer. */
export function buildCuedRecallTask(symbol) {
  if (!symbol || !isNamedFunction(symbol.name)) return { available: false, reason: "no nameable symbol to cue" };
  return {
    available: true,
    kind: "cued-recall",
    id: `recall-${symbol.path}#${symbol.name}`,
    conditions: UNAIDED_CONDITIONS,
    cue: { path: symbol.path },
    prompt: `From memory, without the repository or any assistant: what does the function in ${symbol.path} named like "${symbol.name.slice(0, 3)}…" do, and what does it return?`,
    expected: { symbol: symbol.name },
  };
}

/** Bug localization from a description alone; the gold path stays server-side in `expected`. */
export function buildBugLocalizationTask(description, goldPath) {
  if (!description || !goldPath) return { available: false, reason: "needs a description and a gold path" };
  return {
    available: true,
    kind: "bug-localization",
    id: `localize-${goldPath}`,
    conditions: UNAIDED_CONDITIONS,
    prompt: `Without the repository or any assistant, which file would you open first for this bug? ${description}`,
    expected: { path: goldPath },
  };
}

export function gradeBugLocalization(task, answerPath) {
  const given = String(answerPath ?? "").trim().replace(/^\.\//, "");
  return { correct: given === task.expected.path };
}

export function gradeCuedRecall(task, answerText) {
  const text = String(answerText ?? "");
  return { correct: new RegExp(`\\b${task.expected.symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text) };
}

/** Preserve one graded probe, stamped with the elapsed delay so reports can bucket it. */
export function recordRecallProbe(directory, repositoryId, task, grade, elapsedHours) {
  return appendEvent(directory, repositoryId, {
    kind: UNAIDED_RECALL_KIND,
    taskId: task.id,
    probeType: task.kind,
    correct: grade.correct,
    elapsedHours,
    unaided: true,
  });
}

function isImmediateAttempt(event) {
  return GRADED_KINDS.has(event.kind) && event.kind !== "review" && event.kind !== "delayed-transfer" && typeof event.correct === "boolean";
}

function isRecallProbe(event) {
  return event.kind === UNAIDED_RECALL_KIND && typeof event.correct === "boolean";
}

/**
 * Immediate versus delayed, reported separately. Only probes that were really
 * unaided and at least `delayHours` old count as delayed; an early or aided
 * attempt is excluded rather than silently improving the number.
 */
export function immediateVersusDelayed(events, { delayHours = RECALL_DELAY_HOURS, minimum = MIN_SAMPLE } = {}) {
  const all = events ?? [];
  const immediate = all.filter(isImmediateAttempt);
  const probes = all.filter(isRecallProbe);
  const delayed = probes.filter((event) => event.unaided === true && Number(event.elapsedHours) >= delayHours);
  const excluded = probes.length - delayed.length;
  const immediateRate = rate(immediate.filter((event) => event.correct).length, immediate.length, minimum);
  const delayedRate = rate(delayed.filter((event) => event.correct).length, delayed.length, minimum);
  const gap = immediateRate.value === null || delayedRate.value === null ? null : Math.round((immediateRate.value - delayedRate.value) * 10000) / 10000;
  return { version: UNAIDED_RECALL_VERSION, immediate: immediateRate, delayed: delayedRate, excludedProbes: excluded, gap };
}

/** Plan one check per completed assisted activity. The caller owns persistence. */
export function planDelayedRetentionChecks(activities) {
  const checks = new Map();
  for (const activity of activities ?? []) {
    const completion = Date.parse(activity?.completedAt ?? "");
    if (activity?.assisted !== true || typeof activity.id !== "string" || !activity.id || !Number.isFinite(completion)) continue;
    const id = `retention:${activity.id}`;
    if (checks.has(id)) continue;
    const task = buildCuedRecallTask(activity.symbol);
    const due = new Date(completion + RECALL_DELAY_HOURS * HOUR_MS);
    if (!task.available || !Number.isFinite(due.getTime())) continue;
    checks.set(id, { id, dueAt: due.toISOString(), task });
  }
  return [...checks.values()];
}

/** Return ready checks when the caller opens the learner's local queue. */
export function dueRetentionChecks(checks, now, completedIds = []) {
  const time = Date.parse(now);
  const done = new Set(completedIds);
  return checks.filter((check) => !done.has(check.id) && Date.parse(check.dueAt) <= time);
}

/** Local descriptive report. Each declared cohort has both phases, even
 * when empty. Observations are supplied in chronological order, one eligible
 * response per participant per phase.
 */
export function retentionByCohort(observations, expectedCohorts, {
  minimum = MIN_COHORT_SIZE, maxSampleRatio = 1.5,
} = {}) {
  if (!Number.isSafeInteger(minimum) || minimum < 2 || !Number.isFinite(maxSampleRatio) || maxSampleRatio < 1) {
    throw new RangeError("invalid cohort reporting thresholds");
  }
  const cohorts = new Map([...new Set(expectedCohorts)].map((id) => [
    id, { immediate: new Map(), delayed: new Map() },
  ]));
  for (const observation of observations ?? []) {
    const cohort = cohorts.get(observation?.cohortId);
    if (!cohort || typeof observation.participantId !== "string" || !observation.participantId) continue;
    let phase;
    if (isImmediateAttempt(observation)) phase = "immediate";
    else if (isRecallProbe(observation) && observation.unaided === true &&
        Number.isFinite(observation.elapsedHours) && observation.elapsedHours >= RECALL_DELAY_HOURS) phase = "delayed";
    if (phase && !cohort[phase].has(observation.participantId)) {
      cohort[phase].set(observation.participantId, observation.correct);
    }
  }

  const cells = [...cohorts].flatMap(([cohortId, phases]) => Object.entries(phases).map(([phase, responses]) => {
    const status = responses.size === 0 ? "missing" : responses.size < minimum ? "insufficient" : "available";
    const evidence = status === "available"
      ? rate([...responses.values()].filter(Boolean).length, responses.size, minimum)
      : null;
    return { cohortId, phase, status, evidence };
  }));
  if (!cells.length || cells.some((cell) => !cell.evidence)) return { status: "incomplete", cells };
  const counts = cells.map((cell) => cell.evidence.samples);
  const status = Math.max(...counts) / Math.min(...counts) > maxSampleRatio ? "imbalanced" : "balanced";
  return { status, cells };
}
