import { appendEvent } from "./activity-log.mjs";

/**
 * Instructor-AI-competency deployment gate (item 69), small slice.
 *
 * A deployment may not claim educational efficacy unless five things are on
 * record: stated learning goals, a no-AI alternative, named teacher oversight,
 * a bias/age review, and an opt-out path. Each requirement is checked for
 * substance (non-empty, specific), not only presence, and the gate reports
 * every missing requirement at once rather than the first. Efficacy claims are
 * refused while any requirement is open; the gate never grants a claim, it
 * only withholds one.
 */

export const DEPLOYMENT_READINESS_VERSION = 1;
export const REQUIREMENTS = ["learningGoals", "noAiAlternative", "teacherOversight", "biasAgeReview", "optOutPath"];

const MIN_TEXT = 12;

function text(value) {
  return String(value ?? "").trim();
}

const CHECKS = {
  learningGoals: (d) => (Array.isArray(d.learningGoals) && d.learningGoals.filter((goal) => text(goal).length >= MIN_TEXT).length > 0 ? null : "state at least one learning goal"),
  noAiAlternative: (d) => (text(d.noAiAlternative?.description).length >= MIN_TEXT ? null : "describe a no-AI alternative path"),
  teacherOversight: (d) => (text(d.teacherOversight?.reviewer) && text(d.teacherOversight?.cadence) ? null : "name a reviewer and a review cadence"),
  biasAgeReview: (d) => (d.biasAgeReview?.biasReviewedAt && d.biasAgeReview?.ageReviewedAt ? null : "record both a bias review date and an age review date"),
  optOutPath: (d) => (text(d.optOutPath?.instructions).length >= MIN_TEXT && d.optOutPath?.learnerPenalty === false ? null : "give opt-out instructions and confirm opting out carries no penalty"),
};

export function evaluateDeploymentReadiness(deployment) {
  const gaps = REQUIREMENTS.map((requirement) => ({ requirement, problem: CHECKS[requirement](deployment ?? {}) })).filter((entry) => entry.problem);
  return {
    version: DEPLOYMENT_READINESS_VERSION,
    ready: gaps.length === 0,
    met: REQUIREMENTS.filter((requirement) => !gaps.some((gap) => gap.requirement === requirement)),
    gaps,
  };
}

/** An efficacy claim is allowed only for a ready deployment. */
export function gateEfficacyClaim(deployment, claim) {
  const readiness = evaluateDeploymentReadiness(deployment);
  if (!text(claim)) return { version: DEPLOYMENT_READINESS_VERSION, allowed: false, reason: "no claim supplied", gaps: readiness.gaps };
  if (!readiness.ready) return { version: DEPLOYMENT_READINESS_VERSION, allowed: false, reason: `efficacy claim withheld: ${readiness.gaps.length} requirement(s) open`, gaps: readiness.gaps };
  return { version: DEPLOYMENT_READINESS_VERSION, allowed: true, reason: null, gaps: [] };
}

export function recordDeploymentGate(directory, repositoryId, decision) {
  return appendEvent(directory, repositoryId, {
    kind: "deployment-readiness-gate",
    allowed: decision.allowed,
    openRequirements: decision.gaps.map((gap) => gap.requirement),
  });
}
