import { MIN_COHORT_SIZE } from "./private-cohort-analytics.mjs";
import { appendEvent } from "./activity-log.mjs";

/**
 * Suppress small-cohort analytics (item 79), small slice.
 *
 * `private-cohort-analytics.mjs`'s own `evaluatePrivateCohortAnalytics`
 * already refuses to privatize or release one *axis* of its own cohort
 * report below `MIN_COHORT_SIZE` contributors (reused unmodified below,
 * never re-declared). Nothing in this app applies that same floor at the
 * two places a small-cohort number could still leak out despite that:
 * a dashboard cell built from a *different* aggregation path than that
 * module's own axes, and an export record (Caliper or otherwise — item 70's
 * own Caliper schema is outside this delegation's scope and this module
 * does not build it) that lists per-cell counts alongside a value. Either
 * one releasing a 1-of-3 cell is exactly as identifying as the cohort
 * report item 69 already protects against, just through a different door.
 *
 * Confirmed by grep before writing a line here: zero prior matches for
 * `suppressSmallCohortCell`/`filterDashboardRows`/`filterExportRecords`
 * anywhere in `electron/*.mjs`.
 *
 * This module is deliberately generic over "a dashboard" and "an export":
 * both are, at the point this gate runs, a list of
 * `{ ...fields, contributors }` rows. [`suppressSmallCohortCell`] decides
 * one row; [`filterDashboardRows`]/[`filterExportRecords`] are the same
 * filter applied to the two named surfaces, kept as two functions (rather
 * than one shared one the caller must remember to invoke twice) so each
 * call site's own suppressed-count can be logged and reported under its
 * own name.
 */

export const COHORT_SUPPRESSION_VERSION = 1;

/**
 * Decide whether one row may be shown, given its own contributor count.
 * A row with no numeric `contributors` field at all is conservatively
 * suppressed — a missing count is not evidence that the floor was met.
 */
export function suppressSmallCohortCell(row, options = {}) {
  const minimumCohortSize = options.minimumCohortSize ?? MIN_COHORT_SIZE;
  const contributors = row?.contributors;
  if (!Number.isFinite(contributors)) {
    return { suppressed: true, reason: "row has no contributor count; cannot confirm the cohort floor was met." };
  }
  if (contributors < minimumCohortSize) {
    return { suppressed: true, reason: `${contributors} contributor(s), below the ${minimumCohortSize}-person floor.` };
  }
  return { suppressed: false, reason: null };
}

/** Suppressed rows become a redacted placeholder, never silently vanish: a caller sees why a cell is missing. */
function applySuppression(rows, options) {
  const decided = (rows ?? []).map((row) => ({ row, decision: suppressSmallCohortCell(row, options) }));
  return {
    shown: decided.filter((entry) => !entry.decision.suppressed).map((entry) => entry.row),
    suppressed: decided.filter((entry) => entry.decision.suppressed).map((entry) => ({ ...entry.row, value: null, suppressedReason: entry.decision.reason })),
  };
}

/** Apply the cohort floor to a set of dashboard cells. */
export function filterDashboardRows(rows, options = {}) {
  const { shown, suppressed } = applySuppression(rows, options);
  return { version: COHORT_SUPPRESSION_VERSION, surface: "dashboard", shown, suppressed, suppressedCount: suppressed.length };
}

/** Apply the same cohort floor to a set of export records (e.g. Caliper events). */
export function filterExportRecords(records, options = {}) {
  const { shown, suppressed } = applySuppression(records, options);
  return { version: COHORT_SUPPRESSION_VERSION, surface: "export", shown, suppressed, suppressedCount: suppressed.length };
}

export function recordCohortSuppression(directory, repositoryId, result) {
  return appendEvent(directory, repositoryId, {
    kind: "cohort-suppression",
    surface: result.surface,
    shown: result.shown.length,
    suppressed: result.suppressedCount,
  });
}

/** Gate one combined release. Earlier rows take precedence when a join would
 * expose a group below the floor. Membership stays internal to the gate.
 */
export function suppressCohortJoins(rows, { minimumCohortSize = MIN_COHORT_SIZE } = {}) {
  if (!Number.isSafeInteger(minimumCohortSize) || minimumCohortSize < 2) {
    throw new RangeError("minimumCohortSize must be an integer of at least two");
  }
  const shown = [];
  const suppressed = [];
  let groups = [];

  for (const row of rows ?? []) {
    const ids = row?.memberIds;
    if (!Array.isArray(ids) || ids.some((id) => !(typeof id === "string" && id.length) && !Number.isSafeInteger(id))) {
      suppressed.push({ id: row?.id, reason: "missing-membership" });
      continue;
    }
    const remaining = new Set(ids);
    const contributors = remaining.size;
    if (suppressSmallCohortCell({ contributors }, { minimumCohortSize }).suppressed) {
      suppressed.push({ id: row.id, reason: "small-cohort" });
      continue;
    }

    // Each group contains exactly the people with the same pattern of
    // membership across every row released so far.
    const split = [];
    for (const group of groups) {
      const inside = [];
      const outside = [];
      for (const member of group) (remaining.delete(member) ? inside : outside).push(member);
      split.push(inside, outside);
    }
    split.push([...remaining]);
    const nextGroups = split.filter((group) => group.length > 0);
    if (nextGroups.some((group) => group.length < minimumCohortSize)) {
      suppressed.push({ id: row.id, reason: "small-join" });
      continue;
    }
    groups = nextGroups;
    shown.push({ id: row.id, contributors, value: row.value });
  }
  return { shown, suppressed };
}
