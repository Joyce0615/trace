import { appendEvent } from "./activity-log.mjs";

export const INTERVENTION_REASONS = Object.freeze(["accessibility", "misconception", "policy", "safety"]);
export const INTERVENTION_SCOPES = Object.freeze(["activity", "lesson", "session"]);

export async function recordTeacherIntervention(directory, repositoryId, intervention) {
  const { reasonCode, scope } = intervention ?? {};
  if (!INTERVENTION_REASONS.includes(reasonCode) || !INTERVENTION_SCOPES.includes(scope)) return null;
  return appendEvent(directory, repositoryId, { kind: "teacher-intervention", reasonCode, scope });
}
