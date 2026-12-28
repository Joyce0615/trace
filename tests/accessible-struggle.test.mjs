import test from "node:test";
import assert from "node:assert/strict";
import { evaluateHelpTiming, nextStruggleAction, struggleWindow } from "../electron/productive-struggle-policy.mjs";

const baseline = { experience: "novice", difficulty: "medium" };
const accommodated = { ...baseline, accessibilityPath: "cognitive-load" };

test("documented extra time extends the help deadline for audit and live decisions", () => {
  assert.equal(evaluateHelpTiming({ ...baseline, independentMinutes: 11 }).verdict, "excessive-delay");
  assert.equal(evaluateHelpTiming({ ...accommodated, independentMinutes: 11 }).verdict, "within-policy");
  assert.equal(nextStruggleAction({ ...accommodated, independentMinutes: 11 }).action, "nudge-only");
  assert.equal(nextStruggleAction({ ...accommodated, independentMinutes: 21 }).action, "offer-help-now");
});

test("accommodated sessions still require an independent attempt before answer-bearing help", () => {
  const early = { ...accommodated, independentMinutes: 2 };
  assert.equal(evaluateHelpTiming({ ...early, helpOffered: true, answerBearing: true }).verdict, "premature-leakage");
  assert.equal(nextStruggleAction(early).action, "withhold-answer");
});

test("presentation-only paths keep regular limits and unknown paths fail explicitly", () => {
  assert.deepEqual(struggleWindow("novice", "medium", "screen-reader"), { minMinutes: 3, maxMinutes: 10 });
  assert.equal(evaluateHelpTiming({ ...baseline, accessibilityPath: "unknown", independentMinutes: 1 }).verdict, "invalid-policy-input");
});
