import test from "node:test";
import assert from "node:assert/strict";
import * as copy from "../electron/answer-copy-pattern.mjs";

const answer = "Cache the manifest before resolving imports so repeated traversal avoids opening every source file twice.";

test("flags a near-verbatim response despite formatting and a small edit", () => {
  const result = copy.flagAnswerCopyPattern(
    "CACHE the manifest before resolving imports so repeated traversal avoids opening every source file again!",
    answer,
  );
  assert.equal(result.flagged, true);
});

test("shared required identifiers and syntax do not count toward copying", () => {
  const requiredTerms = ["loadManifest", "resolveImports", "retry", "const cached = await"];
  const response = "const cached = await loadManifest(); resolveImports(cached); retry(cached);";
  assert.equal(copy.flagAnswerCopyPattern(response, response, { requiredTerms }).flagged, false);
});

test("different phrasing and short stock responses stay unflagged", () => {
  assert.equal(copy.flagAnswerCopyPattern("Loading a manifest once eliminates redundant disk reads during dependency lookup.", answer).flagged, false);
  assert.equal(copy.flagAnswerCopyPattern("Return the cached value", "Return the cached value").flagged, false);
});
