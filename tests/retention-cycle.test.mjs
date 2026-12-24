import test from "node:test";
import assert from "node:assert/strict";
import * as recall from "../electron/unaided-recall-probe.mjs";

const completedAt = "2026-12-24T12:00:00Z";
const assistedActivity = {
  id: "activity-1",
  assisted: true,
  completedAt,
  symbol: { name: "loadState", path: "src/state.js" },
};

test("item81 schedules one closed-book check per assisted activity", () => {
  const checks = recall.planDelayedRetentionChecks([assistedActivity, assistedActivity]);
  assert.equal(checks.length, 1);
  assert.deepEqual(checks[0].task.conditions, { repositoryAccess: false, aiAccess: false });
  assert.equal(checks[0].dueAt, "2026-12-26T12:00:00.000Z");
});

test("item81 only surfaces pending checks once due", () => {
  const checks = recall.planDelayedRetentionChecks([assistedActivity]);
  assert.deepEqual(recall.dueRetentionChecks(checks, "2026-12-26T11:59:59Z"), []);
  assert.deepEqual(recall.dueRetentionChecks(checks, checks[0].dueAt), checks);
  assert.deepEqual(recall.dueRetentionChecks(checks, checks[0].dueAt, [checks[0].id]), []);
});

test("item81 ignores unassisted and invalid completions", () => {
  assert.deepEqual(recall.planDelayedRetentionChecks([
    { ...assistedActivity, assisted: false },
    { ...assistedActivity, completedAt: "invalid" },
  ]), []);
});
