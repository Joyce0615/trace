import test from "node:test";
import assert from "node:assert/strict";
import * as recall from "../electron/unaided-recall-probe.mjs";

function events(cohortId, size, kind, patch = {}) {
  return Array.from({ length: size }, (_, index) => ({
    cohortId, participantId: `p-${cohortId}-${index}`, kind, correct: true,
    ...(kind === "unaided-recall" ? { unaided: true, elapsedHours: 48 } : {}),
    ...patch,
  }));
}

test("balanced cohorts expose separate immediate and delayed retention rates", () => {
  const observations = [
    ...events("a", 5, "prediction"), ...events("a", 5, "unaided-recall", { correct: false }),
    ...events("b", 5, "prediction"), ...events("b", 5, "unaided-recall"),
  ];
  const report = recall.retentionByCohort(observations, ["a", "b"]);
  assert.equal(report.status, "balanced");
  assert.deepEqual(report.cells.map(({ cohortId, phase, evidence }) => [cohortId, phase, evidence.value]), [
    ["a", "immediate", 1], ["a", "delayed", 0], ["b", "immediate", 1], ["b", "delayed", 1],
  ]);
});

test("surfaces empty cells and conceals underpowered estimates", () => {
  const observations = [
    ...events("a", 5, "prediction"), ...events("a", 6, "unaided-recall", { elapsedHours: 47 }),
    ...events("b", 2, "unaided-recall"),
  ];
  const report = recall.retentionByCohort(observations, ["a", "b"]);
  assert.equal(report.status, "incomplete");
  assert.deepEqual(report.cells.map(({ status }) => status), ["available", "missing", "missing", "insufficient"]);
  assert.equal(report.cells[3].evidence, null);
});

test("repeated participants do not inflate cells and uneven coverage remains visible", () => {
  const immediate = events("a", 5, "prediction");
  const observations = [
    ...immediate, ...immediate, ...events("a", 5, "unaided-recall"),
    ...events("b", 8, "prediction"), ...events("b", 8, "unaided-recall"),
  ];
  const report = recall.retentionByCohort(observations, ["a", "b"]);
  assert.equal(report.status, "imbalanced");
  assert.equal(report.cells[0].evidence.samples, 5);
});
