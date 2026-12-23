import { appendEvent } from "./activity-log.mjs";

/**
 * Fail-closed teacher deployment checklist (item 80), small slice.
 *
 * This item names four concrete gates a teacher-facing deployment must
 * clear before it is allowed to run with real learners: training freshness
 * (the teacher's own onboarding/training record has not expired),
 * policy acknowledgement (the teacher has actually signed off on the
 * current safeguards policy text, not an old one), an escalation contact
 * (a real, reachable person named for when something goes wrong), and a
 * declared pilot scope (the deployment is bounded to a stated cohort/time
 * window rather than open-ended). None of these four checks exists
 * anywhere in this app yet — confirmed by grep before writing a line here:
 * zero prior matches for `DEPLOYMENT_CHECKLIST_ITEMS`/
 * `evaluateDeploymentChecklist`/`trainingFreshness` in `electron/*.mjs`.
 *
 * Fail-closed, the way this item names it: a missing or unparseable field
 * is never treated as "probably fine" — it is the same failure as an
 * explicit violation. [`evaluateDeploymentChecklist`] returns `ready: true`
 * only when every one of the four checks independently passes; a single
 * missing field anywhere refuses the whole deployment, the same
 * "everything or nothing, and say why" discipline
 * `instructor-ai-competency-gate`-shaped checks elsewhere in this item set
 * already use for unlocking an AI-assisted claim.
 */

export const DEPLOYMENT_CHECKLIST_VERSION = 1;

/** The four named checks, in the order this item states them. */
export const DEPLOYMENT_CHECKLIST_ITEMS = ["training-freshness", "policy-acknowledgement", "escalation-contact", "pilot-scope"];

/** Days a teacher's training record stays valid before it must be refreshed. */
export const TRAINING_FRESHNESS_DAYS = 365;

function daysBetween(fromIso, toIso) {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return (to - from) / 86_400_000;
}

/** Has training happened, and is it still within the freshness window as of `now`? */
export function checkTrainingFreshness(record, now = new Date().toISOString(), options = {}) {
  const maxAgeDays = options.maxAgeDays ?? TRAINING_FRESHNESS_DAYS;
  const completedAt = record?.trainingCompletedAt;
  if (!completedAt) return { passed: false, reason: "no training-completion date on record." };
  const age = daysBetween(completedAt, now);
  if (age === null) return { passed: false, reason: "training-completion date is unparseable." };
  if (age < 0) return { passed: false, reason: "training-completion date is in the future." };
  return age <= maxAgeDays ? { passed: true, reason: null } : { passed: false, reason: `training is ${Math.floor(age)} days old, past the ${maxAgeDays}-day freshness window.` };
}

/** Has the teacher acknowledged the *current* policy version, not a stale one? */
export function checkPolicyAcknowledgement(record, currentPolicyVersion) {
  const acknowledgedVersion = record?.policyAcknowledgedVersion;
  if (!acknowledgedVersion) return { passed: false, reason: "no policy acknowledgement on record." };
  return acknowledgedVersion === currentPolicyVersion
    ? { passed: true, reason: null }
    : { passed: false, reason: `acknowledged policy version '${acknowledgedVersion}' does not match current '${currentPolicyVersion}'.` };
}

/** Is there a real, reachable escalation contact named for this deployment? */
export function checkEscalationContact(record) {
  const contact = record?.escalationContact;
  const name = String(contact?.name ?? "").trim();
  const reachable = String(contact?.email ?? contact?.phone ?? "").trim();
  if (!name || !reachable) return { passed: false, reason: "escalation contact needs both a name and a reachable email or phone." };
  return { passed: true, reason: null };
}

/** Is the deployment bounded to a declared cohort and time window, rather than open-ended? */
export function checkPilotScope(record) {
  const scope = record?.pilotScope;
  const cohortSize = scope?.cohortSize;
  const endsAt = scope?.endsAt;
  if (!Number.isFinite(cohortSize) || cohortSize <= 0) return { passed: false, reason: "pilot scope needs a positive declared cohort size." };
  if (!endsAt || !Number.isFinite(Date.parse(endsAt))) return { passed: false, reason: "pilot scope needs a declared, parseable end date." };
  return { passed: true, reason: null };
}

/**
 * Run all four checks. `ready` is true only if every one passes; any
 * missing/unparseable field fails closed, never defaults to pass.
 */
export function evaluateDeploymentChecklist(record, options = {}) {
  const now = options.now ?? new Date().toISOString();
  const currentPolicyVersion = options.currentPolicyVersion ?? "v1";
  const checks = {
    "training-freshness": checkTrainingFreshness(record, now, options),
    "policy-acknowledgement": checkPolicyAcknowledgement(record, currentPolicyVersion),
    "escalation-contact": checkEscalationContact(record),
    "pilot-scope": checkPilotScope(record),
  };
  const failed = DEPLOYMENT_CHECKLIST_ITEMS.filter((item) => !checks[item].passed);
  return {
    version: DEPLOYMENT_CHECKLIST_VERSION,
    ready: failed.length === 0,
    checks,
    failed,
  };
}

export function recordDeploymentChecklistDecision(directory, repositoryId, teacherId, result) {
  return appendEvent(directory, repositoryId, {
    kind: "deployment-checklist",
    teacherId,
    ready: result.ready,
    failed: result.failed,
  });
}
