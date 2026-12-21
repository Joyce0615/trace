import { forget } from "./telemetry.mjs";
import { MIN_COHORT_SIZE } from "./private-cohort-analytics.mjs";
import { appendEvent } from "./activity-log.mjs";

/**
 * Support withdrawal of telemetry and derived features (item 78), small
 * slice.
 *
 * `telemetry.mjs`'s own `forget` already deletes a learner's local
 * telemetry series on request — reused unmodified below. `vulnerable-
 * profile-minimization.mjs`'s own `invalidateAfterWithdrawal` already walks
 * a `derivedFrom` graph and invalidates *every* artifact transitively
 * derived from a withdrawn source. Neither one answers this item's own,
 * different question: of everything derived from a learner's data, which
 * *aggregate* features are allowed to keep existing after withdrawal
 * because they no longer carry that one learner's identity, and which
 * learner-level features must be purged outright because they still do?
 * Blanket-purging every derived artifact (as item 68's gate correctly does
 * for a *vulnerable* profile, where even an aggregate is refused) would be
 * the wrong rule here — a cohort-level summary that already satisfies
 * `private-cohort-analytics.mjs`'s own `MIN_COHORT_SIZE` floor is not
 * reversed by one contributor leaving, the same "contributing learner moves
 * a cohort by at most one unit" sensitivity bound that module already
 * states and relies on.
 *
 * Confirmed by grep before writing a line here: zero prior matches for
 * `classifyDerivedFeature`/`purgeOnWithdrawal`/`TELEMETRY_WITHDRAWAL_VERSION`
 * anywhere in `electron/*.mjs`.
 *
 * Classification rule, stated rather than hidden: an artifact is
 * `"learner-level"` (always purged on withdrawal) unless it both declares
 * `kind: "aggregate"` *and* names a `contributors` count at or above
 * `MIN_COHORT_SIZE` — an aggregate over fewer learners than that floor is
 * not actually anonymous and is purged exactly like a learner-level one.
 */

export const TELEMETRY_WITHDRAWAL_VERSION = 1;

/**
 * Classify one derived artifact. `artifact` is
 * `{ id, kind: "learner-level" | "aggregate", contributors? }`. Anything
 * that does not explicitly declare itself a sufficiently-large aggregate is
 * conservatively learner-level — the default is to purge, not to keep.
 */
export function classifyDerivedFeature(artifact, options = {}) {
  const minimumCohortSize = options.minimumCohortSize ?? MIN_COHORT_SIZE;
  if (artifact?.kind === "aggregate" && Number.isFinite(artifact?.contributors) && artifact.contributors >= minimumCohortSize) {
    return { retained: true, reason: null };
  }
  if (artifact?.kind === "aggregate") {
    return { retained: false, reason: `aggregate has only ${artifact?.contributors ?? 0} contributors, below the ${minimumCohortSize} floor; not anonymous enough to retain.` };
  }
  return { retained: false, reason: "learner-level artifact; always purged on withdrawal." };
}

/**
 * Decide, for a whole set of derived artifacts, which are purged and which
 * survive a withdrawal. Never mutates storage itself — a caller owns the
 * actual deletion, same discipline every other gate module in this app
 * already follows.
 */
export function purgeOnWithdrawal(artifacts, options = {}) {
  const classified = (artifacts ?? []).map((artifact) => ({ artifact, decision: classifyDerivedFeature(artifact, options) }));
  const purged = classified.filter((entry) => !entry.decision.retained).map((entry) => entry.artifact.id);
  const retained = classified.filter((entry) => entry.decision.retained).map((entry) => entry.artifact.id);
  return { version: TELEMETRY_WITHDRAWAL_VERSION, purged, retained };
}

/**
 * The full withdrawal: forget the learner's own local telemetry (via
 * `telemetry.mjs`'s own `forget`, unmodified) and purge every learner-level
 * derived artifact, keeping only aggregates that clear the cohort floor.
 */
export function withdrawTelemetryAndDerivedFeatures(telemetryState, derivedArtifacts, options = {}) {
  const telemetryResult = forget(telemetryState, {});
  const artifactResult = purgeOnWithdrawal(derivedArtifacts, options);
  return {
    version: TELEMETRY_WITHDRAWAL_VERSION,
    telemetryState: telemetryResult.state,
    deletedTelemetrySeries: telemetryResult.deletedSeries,
    purgedArtifacts: artifactResult.purged,
    retainedAggregates: artifactResult.retained,
  };
}

export function recordWithdrawalOutcome(directory, repositoryId, result) {
  return appendEvent(directory, repositoryId, {
    kind: "telemetry-withdrawal",
    deletedTelemetrySeries: result.deletedTelemetrySeries,
    purgedArtifacts: result.purgedArtifacts.length,
    retainedAggregates: result.retainedAggregates.length,
  });
}
