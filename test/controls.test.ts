// Controls the chat adds: a reply's ```controls blocks are read, each control is checked
// against the card and the engine's schema as installed (its view, op and parameter, and that
// both ends of a slider are values the op takes), and the model is told what it can ask for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CARDS, type PipelineCard } from "../src/cards.ts";
import { checkControl, paramsContext, replyControls } from "../src/controls.ts";
import type { Schema } from "../src/fields.ts";

const SCHEMA = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)),
  "../node_modules/chunkmirage/src/generated/chunkmirage.schema.json"), "utf8")) as Schema;
const contacts = CARDS.find((c) => c.id === "contacts") as PipelineCard;
const error = (raw: unknown) => {
  const got = checkControl(contacts, SCHEMA, raw);
  assert.ok("error" in got, JSON.stringify(got));
  return got.error;
};

test("a reply's controls blocks are read, and one that is not JSON is said", () => {
  const reply = "A slider for the size.\n```controls\n[{\"view\": \"mito\", \"op\": 1, \"param\": \"min_size\"}]\n```\n"
    + "And one more:\n```controls\n{\"view\": \"er\", \"op\": 0, \"param\": \"low\"}\n```\n```python\ndef apply(block):\n    return block\n```\n"
    + "```controls\n[{view: 1}]\n```\n";
  const { items, errors } = replyControls(reply);
  assert.deepEqual(items, [{ view: "mito", op: 1, param: "min_size" }, { view: "er", op: 0, param: "low" }]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^a controls block is not JSON/);
  assert.deepEqual(replyControls("no blocks here"), { items: [], errors: [] });
});

test("a number gets a slider, true/false a checkbox, with the schema's range where it gives one", () => {
  assert.deepEqual(checkControl(contacts, SCHEMA, { view: "mito", op: 1, param: "min_size", label: "Smallest mito", min: 0, max: 500 }),
    { control: { view: "mito", op: 1, param: "min_size", label: "Smallest mito", kind: "slider", min: 0, max: 500, step: 1, unit: "" } });
  assert.deepEqual(checkControl(contacts, SCHEMA, { view: "mito", op: 1, param: "connectivity" }),  // 1 to 3 in the schema
    { control: { view: "mito", op: 1, param: "connectivity", label: "connectivity", kind: "slider", min: 1, max: 3, step: 1, unit: "" } });
  const distance = checkControl(contacts, SCHEMA, { view: "contacts", op: 0, param: "distance", min: 4, max: 60, unit: " nm" });
  assert.ok("control" in distance && distance.control.kind === "slider" && distance.control.step === 0.5 && distance.control.unit === " nm", JSON.stringify(distance));
});

test("a control the card or the schema does not allow is refused, saying why", () => {
  assert.equal(error({ view: "nowhere", op: 0, param: "low" }), "no view nowhere: the views are mito, er, contacts");
  assert.equal(error({ view: "er", op: 3, param: "low" }), "er has no op 3: its ops are 0 threshold");
  assert.equal(error({ view: "er", op: 0, param: "colour" }), "threshold has no colour: it has low, high, value");
  assert.equal(error({ view: "er", op: 0, param: "low" }), "give low a min and a max: the schema gives no range");
  assert.equal(error({ view: "mito", op: 1, param: "min_size", min: -5, max: 50 }), "min_size is at least 0 (the slider's end -5)");
  assert.equal(error({ view: "mito", op: 1, param: "min_size", min: 50, max: 50 }), "min_size's min must be below its max");
  assert.equal(error({ view: "mito", op: 1, param: "connectivity", min: 1, max: 6 }), "connectivity is at least 1 and at most 3 (the slider's end 6)");
  assert.equal(error([1]), "a control is an object: view, op, param, label, min, max");
});

test("the model is told each op's parameters, with their values now", () => {
  const said = paramsContext(contacts, SCHEMA, (view) => contacts.views[view].ops ?? []);
  assert.match(said, /^- view mito, op 1 label: min_size=50 \(a number 0\.\.\), connectivity=\d \(a number 1\.\.3\)/m);
  assert.match(said, /^- view contacts, op 0 contacts: radius=3 \(a number 0\.2\.\.32\), distance=12 \(a number 0\.\., or null\)/m);
  assert.equal(said.split("\n").length, 5);  // mito 2, er 1, contacts 2
});
