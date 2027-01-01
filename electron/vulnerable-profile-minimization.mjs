import { appendEvent } from "./activity-log.mjs";

/**
 * Data minimization for vulnerable learner profiles (item 68), small slice.
 *
 * Minors and sensitive cohorts default to the most restrictive setting rather
 * than opting in to it: local processing only, a minimum field allowlist, and
 * no cohort export. When consent is withdrawn, every artifact derived from the
 * withdrawn source is invalidated transitively, so a summary built from a
 * summary does not outlive the data it came from. Pure; callers own storage.
 */

export const VULNERABLE_PROFILE_VERSION = 1;
export const PROFILE_KINDS = ["adult", "minor", "sensitive-cohort"];

/** Fields a vulnerable profile may retain. Everything else is dropped, not masked. */
export const MINIMUM_FIELDS = Object.freeze(["kind", "skillId", "correct", "at"]);

export function defaultsForProfile(profileKind) {
  if (!PROFILE_KINDS.includes(profileKind)) return { version: VULNERABLE_PROFILE_VERSION, valid: false, reason: `unknown profile kind '${profileKind}'` };
  const vulnerable = profileKind !== "adult";
  return {
    version: VULNERABLE_PROFILE_VERSION,
    valid: true,
    profileKind,
    vulnerable,
    processing: vulnerable ? "local-only" : "local-preferred",
    allowedFields: vulnerable ? [...MINIMUM_FIELDS] : null,
    cohortExport: !vulnerable,
  };
}

/** Drop every field a vulnerable profile may not retain. Adults pass through unchanged. */
export function minimizeRecord(record, profileKind) {
  const defaults = defaultsForProfile(profileKind);
  if (!defaults.valid) return null;
  if (!defaults.vulnerable) return { ...record };
  return Object.fromEntries(Object.entries(record ?? {}).filter(([key]) => defaults.allowedFields.includes(key)));
}

/** Refusal reason, or null when export is allowed. A caller cannot override it for a vulnerable profile. */
export function cohortExportRefusal(profileKind, explicitOverride = false) {
  void explicitOverride; // Accepted and ignored on purpose: vulnerable profiles have no override path.
  const defaults = defaultsForProfile(profileKind);
  if (!defaults.valid) return defaults.reason;
  return defaults.cohortExport ? null : `${profileKind} profiles are never exported to a cohort`;
}

/**
 * Everything to delete when `sourceId`'s consent is withdrawn. `artifacts` is
 * `[{ id, derivedFrom: [ids] }]`; a root source has no `derivedFrom`. Cycles
 * terminate, and a derived artifact is invalidated if ANY of its inputs is.
 */
export function invalidateAfterWithdrawal(artifacts, sourceId) {
  const list = artifacts ?? [];
  const invalid = new Set([sourceId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const artifact of list) {
      if (invalid.has(artifact.id)) continue;
      if ((artifact.derivedFrom ?? []).some((parent) => invalid.has(parent))) {
        invalid.add(artifact.id);
        changed = true;
      }
    }
  }
  invalid.delete(sourceId);
  const known = new Set(list.map((artifact) => artifact.id));
  return { version: VULNERABLE_PROFILE_VERSION, sourceId, sourceKnown: known.has(sourceId), invalidated: list.filter((artifact) => invalid.has(artifact.id)).map((artifact) => artifact.id) };
}

export function recordWithdrawal(directory, repositoryId, result) {
  return appendEvent(directory, repositoryId, { kind: "consent-withdrawal", sourceId: result.sourceId, invalidated: result.invalidated.length });
}

/** Route classified records at a sink boundary. The caller supplies trusted
 * profile metadata and a handler for each actual destination.
 */
export async function routeProfileRecord(profileKind, destination, record, handlers) {
  const profile = defaultsForProfile(profileKind);
  if (!profile.valid) return { allowed: false, reason: "unknown-profile" };
  if (!["local", "network", "export"].includes(destination)) return { allowed: false, reason: "unknown-destination" };
  if (profile.vulnerable && destination !== "local") return { allowed: false, reason: "local-only" };
  const write = handlers?.[destination];
  if (typeof write !== "function") return { allowed: false, reason: "no-handler" };
  return { allowed: true, result: await write(minimizeRecord(record, profileKind)) };
}
