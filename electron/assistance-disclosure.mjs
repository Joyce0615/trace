import { appendEvent } from "./activity-log.mjs";

export const DISCLOSURE_TOOLS = Object.freeze(["codex", "claude", "local-model"]);

export function buildAssistanceDisclosure(input) {
  const { tool, activityId, acknowledged, policyVersion } = input ?? {};
  if (!DISCLOSURE_TOOLS.includes(tool) || typeof acknowledged !== "boolean") return null;
  if (typeof activityId !== "string" || !/^[a-z0-9][a-z0-9_.:#-]{0,127}$/i.test(activityId)) return null;
  if (typeof policyVersion !== "string" || !/^[a-z0-9][a-z0-9_.-]{0,31}$/i.test(policyVersion)) return null;
  return { kind: "ai-assistance-disclosure", tool, activityId, acknowledged, policyVersion };
}

export async function recordAssistanceDisclosure(directory, repositoryId, input) {
  const receipt = buildAssistanceDisclosure(input);
  return receipt ? appendEvent(directory, repositoryId, receipt) : null;
}
