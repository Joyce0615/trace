import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readEvents } from "../electron/activity-log.mjs";
import * as disclosure from "../electron/assistance-disclosure.mjs";

const receipt = { tool: "codex", activityId: "prediction-143", acknowledged: true, policyVersion: "2.1" };

test("records the receipt with a policy version and drops raw assistance text", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "disclosure-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await disclosure.recordAssistanceDisclosure(directory, "repository", { ...receipt, prompt: "private", transcript: "private" });
  const [persisted] = await readEvents(directory, "repository");
  const { id, at, ...fields } = persisted;
  assert.ok(id && at);
  assert.deepEqual(fields, { ...receipt, kind: "ai-assistance-disclosure" });
});

test("retains explicit non-acknowledgement and rejects missing or coerced decisions", () => {
  assert.equal(disclosure.buildAssistanceDisclosure({ ...receipt, acknowledged: false }).acknowledged, false);
  assert.equal(disclosure.buildAssistanceDisclosure({ ...receipt, acknowledged: undefined }), null);
  assert.equal(disclosure.buildAssistanceDisclosure({ ...receipt, acknowledged: "true" }), null);
});

test("requires supported tools and bounded activity and policy identifiers", () => {
  for (const patch of [{ tool: "external chat" }, { activityId: " " }, { policyVersion: "unstructured policy text" }, { activityId: "a".repeat(129) }]) {
    assert.equal(disclosure.buildAssistanceDisclosure({ ...receipt, ...patch }), null);
  }
});
