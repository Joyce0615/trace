import { createHmac } from "node:crypto";
import { scanText } from "./secret-scanner.mjs";
import { appendEvent } from "./activity-log.mjs";

/**
 * Privacy-filtered Caliper export (item 70), small slice.
 *
 * Maps only consented, necessary, de-identified learning events to a minimal
 * IMS Caliper-shaped record. The mapper builds each output from an allowlist
 * of fields (it never copies an input object), so a raw prompt, a source
 * secret, or unrestricted learner state cannot ride along by accident.
 * Anything it refuses is returned with a reason rather than silently dropped.
 * The learner is represented only by a keyed pseudonym; the key stays local.
 */

export const CALIPER_EXPORT_VERSION = 1;
export const CALIPER_CONTEXT = "http://purl.imsglobal.org/ctx/caliper/v1p2";

/** Event kinds with a defined mapping, and the minimal Caliper action each becomes. */
export const EXPORTABLE_KINDS = Object.freeze({
  "executable-quiz": "Completed",
  explanation: "Completed",
  prediction: "Completed",
  probe: "Completed",
  "unaided-recall": "Completed",
});

/** Every field the output may contain. Anything else on the input is ignored. */
export const OUTPUT_FIELDS = Object.freeze(["@context", "type", "action", "actor", "object", "eventTime", "outcome"]);

/** Input fields that signal raw content; an event carrying any of them is refused, not stripped. */
const FORBIDDEN_INPUT_FIELDS = ["prompt", "text", "answer", "code", "diff", "source", "email", "name", "learnerState", "mastery"];

export function pseudonymize(learnerId, key) {
  return `urn:uuid:${createHmac("sha256", String(key)).update(String(learnerId)).digest("hex").slice(0, 32)}`;
}

/** Why an event may not be exported, or null. Order: consent, necessity, content. */
export function exportRefusal(event, { consent }) {
  if (consent !== true) return "no consent on record";
  if (!event || !(event.kind in EXPORTABLE_KINDS)) return `kind '${event?.kind}' has no necessary Caliper mapping`;
  const present = FORBIDDEN_INPUT_FIELDS.filter((field) => field in event);
  if (present.length) return `event carries raw content fields: ${present.join(", ")}`;
  if (scanText(JSON.stringify(event)).length) return "event contains a secret-like value";
  if (!Number.isFinite(Date.parse(event.at ?? ""))) return "event has no valid timestamp";
  return null;
}

export function toCaliperEvent(event, { learnerId, pseudonymKey, consent, objectBase = "urn:trace:task" }) {
  const refusal = exportRefusal(event, { consent });
  if (refusal) return { exported: false, reason: refusal, record: null };
  if (!pseudonymKey) return { exported: false, reason: "no pseudonym key; refusing to export an identifiable actor", record: null };
  const record = {
    "@context": CALIPER_CONTEXT,
    type: "AssessmentItemEvent",
    action: EXPORTABLE_KINDS[event.kind],
    actor: { id: pseudonymize(learnerId, pseudonymKey), type: "Person" },
    object: { id: `${objectBase}:${event.kind}`, type: "AssessmentItem" },
    eventTime: new Date(event.at).toISOString(),
  };
  if (typeof event.correct === "boolean") record.outcome = { result: event.correct ? "correct" : "incorrect" };
  return { exported: true, reason: null, record };
}

export function exportBatch(events, options) {
  const results = (events ?? []).map((event) => toCaliperEvent(event, options));
  return {
    version: CALIPER_EXPORT_VERSION,
    records: results.filter((result) => result.exported).map((result) => result.record),
    refused: results.filter((result) => !result.exported).map((result) => result.reason),
  };
}

export function recordExport(directory, repositoryId, batch) {
  return appendEvent(directory, repositoryId, { kind: "caliper-export", exported: batch.records.length, refused: batch.refused.length });
}
