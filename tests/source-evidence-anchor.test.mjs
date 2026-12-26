import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as explanation from "../electron/explanation-grader.mjs";

const path = "src/state.js";
const source = "export const loaded = true;\n";
const snapshot = { files: [{ path, blobId: createHash("sha256").update(source).digest("hex") }] };
const task = {
  entry: { name: "load", path, line: 1 },
  observed: { functions: [], order: [], raised: false },
};

async function evidenceGrade(answer, read, repository = snapshot) {
  const grade = await explanation.gradeExplanationWithCurrentSource(task, answer, repository, read);
  return grade.criteria.find((criterion) => criterion.id === "cites-source");
}

test("awards evidence credit only for actual lines in the current snapshot", async () => {
  const grade = await explanation.gradeExplanationWithCurrentSource(
    task, `See ${path}:1, ${path}:2 and ${path}:0`, snapshot, async () => source,
  );
  assert.equal(grade.criteria.find((criterion) => criterion.id === "cites-source").passed, true);
  assert.deepEqual(grade.citations.map((citation) => citation.valid), [true, false, false]);
});

test("checks git blob fingerprints and rejects changed lines", async () => {
  const blobId = createHash("sha1").update(`blob ${Buffer.byteLength(source)}\0`).update(source).digest("hex");
  const repository = { files: [{ path, blobId }] };
  assert.equal((await evidenceGrade(`See ${path}:1`, async () => source, repository)).passed, true);
  assert.equal((await evidenceGrade(`See ${path}:1`, async () => source.replace("true", "null"), repository)).passed, false);
});

test("unreadable, unindexed and unfingerprinted files receive no credit", async () => {
  const reader = async (name) => {
    assert.equal(name, path);
    throw new Error("removed");
  };
  const grade = await evidenceGrade(`See other.js:1 or ${path}:1`, reader);
  assert.equal(grade.passed, false);
  const unknown = await evidenceGrade(`See ${path}:1`, async () => source, { files: [{ path }] });
  assert.equal(unknown.passed, false);
});
