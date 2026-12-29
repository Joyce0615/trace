import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readEvents } from "../electron/activity-log.mjs";
import * as intervention from "../electron/teacher-intervention.mjs";

async function localLog(t) {
  const directory = await mkdtemp(join(tmpdir(), "intervention-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("persists only the coded reason and scope alongside log metadata", async (t) => {
  const directory = await localLog(t);
  await intervention.recordTeacherIntervention(directory, "repository", {
    reasonCode: "misconception", scope: "activity", prompt: "private learner text", teacherNote: "private note",
  });
  const [event] = await readEvents(directory, "repository");
  const { id, at, ...fields } = event;
  assert.ok(id && at);
  assert.deepEqual(fields, { kind: "teacher-intervention", reasonCode: "misconception", scope: "activity" });
});

test("rejects invalid reasons and scopes without writing an event", async (t) => {
  const directory = await localLog(t);
  for (const input of [{ reasonCode: "private note", scope: "activity" }, { reasonCode: "accessibility", scope: "student name" }, null]) {
    assert.equal(await intervention.recordTeacherIntervention(directory, "repository", input), null);
  }
  assert.deepEqual(await readEvents(directory, "repository"), []);
});

test("concurrent interventions append independently", async (t) => {
  const directory = await localLog(t);
  await Promise.all([
    intervention.recordTeacherIntervention(directory, "repository", { reasonCode: "accessibility", scope: "lesson" }),
    intervention.recordTeacherIntervention(directory, "repository", { reasonCode: "policy", scope: "session" }),
  ]);
  assert.deepEqual((await readEvents(directory, "repository")).map((event) => event.reasonCode), ["accessibility", "policy"]);
});
