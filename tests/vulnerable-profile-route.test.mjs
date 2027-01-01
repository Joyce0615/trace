import test from "node:test";
import assert from "node:assert/strict";
import * as privacy from "../electron/vulnerable-profile-minimization.mjs";

test("minor and sensitive profiles cannot reach network or export sinks", async () => {
  const forbidden = () => assert.fail("a protected record reached an outbound sink");
  const destinations = { network: forbidden, export: forbidden };
  for (const profile of ["minor", "sensitive-cohort"]) {
    for (const target of ["network", "export"]) {
      const record = { get prompt() { assert.fail("outbound route read protected data"); } };
      const result = await privacy.routeProfileRecord(profile, target, record, destinations);
      assert.deepEqual(result, { allowed: false, reason: "local-only" });
    }
  }
});

test("local processing only receives the existing vulnerable-profile allowlist", async () => {
  const record = { kind: "quiz", skillId: "parsing", correct: true, prompt: "private", diagnosis: "private" };
  const result = await privacy.routeProfileRecord("minor", "local", record, { local: async (input) => input });
  assert.deepEqual(result, { allowed: true, result: { kind: "quiz", skillId: "parsing", correct: true } });
});

test("fails closed for unknown classifications and destinations", async () => {
  const handlers = { network: () => assert.fail("unclassified record was sent") };
  assert.equal((await privacy.routeProfileRecord(undefined, "network", {}, handlers)).allowed, false);
  assert.equal((await privacy.routeProfileRecord("minor", "cache-upload", {}, handlers)).allowed, false);
  assert.equal((await privacy.routeProfileRecord("adult", "export", {}, handlers)).allowed, false);
});

test("routes an adult record through an explicitly selected outbound sink", async () => {
  const record = { kind: "quiz" };
  const result = await privacy.routeProfileRecord("adult", "export", record, { export: async (input) => input.kind });
  assert.deepEqual(result, { allowed: true, result: "quiz" });
});
