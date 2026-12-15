// Op parameters as form fields, from the engine's schema as installed: each kind of parameter
// gets its field, a typed value is checked against the schema's bounds, and every op the demo
// cards use has fields that take the values the cards give.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CARDS } from "../src/cards.ts";
import { check, opFields, shown, type Field, type Schema } from "../src/fields.ts";

const SCHEMA = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)),
  "../node_modules/chunkmirage/src/generated/chunkmirage.schema.json"), "utf8")) as Schema;
const fieldOf = (op: string, name: string): Field => {
  const f = opFields(SCHEMA, op)?.find((x) => x.name === name);
  assert.ok(f, `${op}.${name}`);
  return f;
};

test("each kind of parameter gets its field", () => {
  assert.deepEqual(opFields(SCHEMA, "label")?.map((f) => [f.name, f.kind]), [["min_size", "number"], ["connectivity", "slider"]]);
  const connectivity = fieldOf("label", "connectivity");
  assert.ok(connectivity.kind === "slider" && connectivity.min === 1 && connectivity.max === 3 && connectivity.step === 1 && connectivity.integer, JSON.stringify(connectivity));
  const radius = fieldOf("contacts", "radius");  // above 0, at most 32: a slider from one step in
  assert.ok(radius.kind === "slider" && radius.step === 0.2 && radius.min === 0.2 && radius.max === 32, JSON.stringify(radius));
  assert.equal(fieldOf("threshold", "high").kind, "number");
  assert.equal(fieldOf("threshold", "high").nullable, true);
  assert.deepEqual(fieldOf("morphology", "operation"), { ...fieldOf("morphology", "operation"), kind: "select", options: ["open", "close", "erode", "dilate"] });
  assert.equal((fieldOf("normalized_difference", "pair") as { length?: number }).length, 2);
  assert.equal(fieldOf("cast", "clip").kind, "checkbox");
  assert.equal(fieldOf("cast", "dtype").kind, "text");
  assert.equal(opFields(SCHEMA, "no_such_op"), null);
});

test("what is typed is checked against the schema", () => {
  const connectivity = fieldOf("label", "connectivity"), high = fieldOf("threshold", "high"), pair = fieldOf("normalized_difference", "pair");
  assert.deepEqual(check(connectivity, "2"), { value: 2 });
  assert.deepEqual(check(connectivity, "4"), { error: "connectivity is at least 1 and at most 3" });
  assert.deepEqual(check(connectivity, "1.5"), { error: "connectivity is a whole number" });
  assert.deepEqual(check(fieldOf("contacts", "radius"), "0"), { error: "radius is above 0 and at most 32" });
  assert.deepEqual(check(high, ""), { value: null });  // empty: none
  assert.deepEqual(check(fieldOf("threshold", "low"), ""), { error: "low needs a value" });
  assert.deepEqual(check(pair, "2, 3"), { value: [2, 3] });
  assert.deepEqual(check(pair, "2"), { error: "pair is 2 whole numbers" });
  assert.deepEqual(check(fieldOf("morphology", "operation"), "shrink"), { error: "operation is one of open, close, erode, dilate" });
  assert.deepEqual(check(fieldOf("cast", "clip"), false), { value: false });
});

test("every op of the demo cards has fields, which take the values the cards give", () => {
  let ops = 0;
  for (const card of CARDS) {
    if (card.kind !== "pipeline" && card.kind !== "map") continue;
    for (const [view, v] of Object.entries(card.views)) {
      for (const op of v.ops ?? []) {
        if (op.op === "python") continue;  // the code panel's
        const fields = opFields(SCHEMA, String(op.op));
        assert.ok(fields, `${card.id}/${view}: ${op.op}`);
        for (const [name, value] of Object.entries(op)) {
          if (name === "op") continue;
          const f = fields.find((x) => x.name === name);
          assert.ok(f, `${card.id}/${view}: ${op.op}.${name}`);
          assert.deepEqual(check(f, f.kind === "checkbox" ? Boolean(value) : shown(value)), { value }, `${card.id}/${view}: ${op.op}.${name}`);
        }
        ops++;
      }
    }
  }
  assert.ok(ops > 10, `${ops} ops`);
});
