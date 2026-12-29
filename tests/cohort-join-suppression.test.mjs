import test from "node:test";
import assert from "node:assert/strict";
import * as cohort from "../electron/cohort-suppression.mjs";

const row = (id, memberIds) => ({ id, memberIds, value: 42 });
const release = (rows) => cohort.suppressCohortJoins(rows, { minimumCohortSize: 3 });

test("withholds a second individually releasable total that isolates one contributor", () => {
  const result = release([row("all", [1, 2, 3, 4]), row("subset", [1, 2, 3])]);
  assert.deepEqual(result.shown, [{ id: "all", contributors: 4, value: 42 }]);
  assert.deepEqual(result.suppressed, [{ id: "subset", reason: "small-join" }]);
});

test("withholds a join that isolates a small intersection", () => {
  const result = release([row("left", [1, 2, 3, 4]), row("right", [4, 5, 6, 7])]);
  assert.deepEqual(result.suppressed, [{ id: "right", reason: "small-join" }]);
});

test("retains disjoint, identical and safely overlapping cohorts", () => {
  const result = release([
    row("first", [1, 2, 3, 4, 5, 6]),
    row("same", [1, 2, 3, 4, 5, 6]),
    row("disjoint", [10, 11, 12]),
    row("overlap", [4, 5, 6, 7, 8, 9]),
  ]);
  assert.equal(result.shown.length, 4);
  assert.deepEqual(result.suppressed, []);
});

test("missing contributor sets and duplicate entries cannot satisfy the floor", () => {
  const result = release([{ id: "unknown", value: 42 }, row("duplicates", [1, 1, 2])]);
  assert.deepEqual(result.shown, []);
  assert.equal(result.suppressed.length, 2);
});

test("withholds a third total that splits a previously safe shared cell", () => {
  const result = release([
    row("left", [1, 2, 3, 4, 5, 6]),
    row("right", [4, 5, 6, 7, 8, 9]),
    row("combined", [1, 2, 3, 4, 7, 8, 9]),
  ]);
  assert.deepEqual(result.suppressed, [{ id: "combined", reason: "small-join" }]);
});
