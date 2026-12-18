// The page's state in its address: it is read back as written, a link from before it still
// opens, the parameters kept are checked against the schema, Python keeps to the card's
// views, and the viewer comes back with this visit's sources.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CARDS, type PipelineCard } from "../src/cards.ts";
import type { Schema } from "../src/fields.ts";
import { changedParams, pythonOps, readState, restoreParams, viewerKept, viewerRestored, writeState } from "../src/state.ts";

const SCHEMA = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)),
  "../node_modules/chunkmirage/src/generated/chunkmirage.schema.json"), "utf8")) as Schema;
const contacts = CARDS.find((c) => c.id === "contacts") as PipelineCard;

test("the state is read back as written, and a page as the card made it has none", () => {
  const state = { params: { contacts: { 0: { distance: 20 } } }, code: "mito", python: {}, viewer: { crossSectionScale: 2 } };
  const hash = writeState(state);
  assert.ok(hash.startsWith("#state="));
  assert.deepEqual(readState(hash), { params: { contacts: { 0: { distance: 20 } } }, code: "mito", viewer: { crossSectionScale: 2 } });
  assert.equal(writeState({ params: {}, python: {} }), "");
  assert.deepEqual(readState(""), {});
  assert.deepEqual(readState("#state=%7Bnot json"), {});
  assert.deepEqual(readState("#state=%5B1%5D"), {});  // a list, not a state
});

test("a link from before the state opens its Python, not run", () => {
  const python = { mito: { op: "python", code: "def apply(block):\n    return block\n" } };
  assert.deepEqual(readState(`#python=${encodeURIComponent(JSON.stringify(python))}`), { pending: python });
});

test("only the parameters changed from the card's are kept", () => {
  const ops = structuredClone(contacts.views.contacts.ops!);
  ops[0] = { ...ops[0], distance: 20 };
  assert.deepEqual(changedParams(contacts, { contacts: ops, mito: structuredClone(contacts.views.mito.ops!) }), { contacts: { 0: { distance: 20 } } });
});

test("the parameters kept are checked against the schema", () => {
  const { edited, refused } = restoreParams(contacts, SCHEMA, {
    contacts: { 0: { distance: 20 }, 1: { min_size: -5 } },  // min_size is at least 0
    mito: { 1: { connectivity: 2, colour: 3 } },  // label has no colour
    nowhere: { 0: { low: 1 } },
  });
  assert.equal(edited.contacts[0].distance, 20);
  assert.equal(edited.contacts[1].min_size, 50, "a value out of bounds leaves the card's");
  assert.equal(edited.mito[1].connectivity, 2);
  assert.equal(edited.er, undefined);
  assert.deepEqual(refused, ["min_size is at least 0", "label has no colour", "no view nowhere"]);
  assert.equal(contacts.views.contacts.ops![0].distance, 12, "the card itself is not changed");
});

test("Python keeps to the card's views, each its code and sliders", () => {
  const code = "def apply(block):\n    return block\n";
  assert.deepEqual(pythonOps(contacts, {
    mito: { op: "python", code, params: { band: 4 }, extra: 1 },
    nowhere: { op: "python", code },
    er: { op: "threshold", low: 1 },
    contacts: { op: "python", code: 3 },
  }), { mito: { op: "python", code, params: { band: 4 } } });
  assert.deepEqual(pythonOps(contacts, "text"), {});
});

test("the viewer comes back with this visit's sources", () => {
  const made = { crossSectionScale: 1, layers: [
    { type: "image", name: "em", source: "zarr3://new/em/" },
    { type: "segmentation", name: "mito", source: "zarr3://new/mito/" },
    { type: "segmentation", name: "er", source: "zarr3://new/er/", visible: false },
  ] };
  const kept = viewerKept({ size: [800, 600], crossSectionScale: 4, position: [1, 2, 3], layers: [
    { type: "image", name: "em", source: "zarr3://old/em/", shader: "void main() {}" },
    { type: "image", name: "mito", source: "zarr3://old/mito~2/", visible: false },  // the code made it an image
    { type: "segmentation", name: "er", source: "zarr3://old/er/" },  // shown now
    { type: "image", name: "gone", source: "zarr3://old/gone/" },
  ] });
  assert.equal(JSON.stringify(kept).includes("old"), false, "no source is kept");
  assert.equal("size" in kept, false);
  assert.deepEqual(viewerRestored(made, kept), { crossSectionScale: 4, position: [1, 2, 3], layers: [
    { type: "image", name: "em", source: "zarr3://new/em/", shader: "void main() {}" },
    { type: "segmentation", name: "mito", source: "zarr3://new/mito/", visible: false },
    { type: "segmentation", name: "er", source: "zarr3://new/er/" },
  ] });
});
