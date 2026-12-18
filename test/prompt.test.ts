// The chat's instructions name the GPU calls the engine has: the filters of an array on the
// GPU, and gpu's to_device, ndimage and host, read from the engine's Python as installed. A new
// engine with other filters fails here until the instructions name them. Their example of
// controls is one the page takes, on the contacts demo, under the schema installed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CARDS, type PipelineCard } from "../src/cards.ts";
import { checkControl, replyControls } from "../src/controls.ts";
import type { Schema } from "../src/fields.ts";
import { CONTROLS_EXAMPLE, GPU_EXAMPLE, GPU_FILTERS, SYSTEM } from "../src/prompt.ts";

const PYTHON = resolve(dirname(fileURLToPath(import.meta.url)), "../node_modules/chunkmirage/python");
const read = (file: string) => readFileSync(resolve(PYTHON, file), "utf8");

test("the instructions name the filters an array on the GPU has, all of them", () => {
  const made = /^ndimage = _Filters\(([^)]*)\)/m.exec(read("chunkmirage_contrib/webgpu.py"));
  assert.ok(made, "chunkmirage_contrib/webgpu.py makes its ndimage as _Filters(name=function, ...)");
  const names = [...made[1].matchAll(/(\w+)=/g)].map((m) => m[1]);
  assert.deepEqual([...GPU_FILTERS].sort(), names.sort());
  for (const name of GPU_FILTERS) assert.ok(SYSTEM.includes(name), name);
});

test("the instructions' GPU calls are chunkmirage.gpu's", () => {
  const gpu = read("chunkmirage/gpu.py");
  for (const name of ["to_device", "ndimage", "host"]) {
    assert.match(gpu, new RegExp(`^def ${name}\\(`, "m"), name);
    assert.ok(GPU_EXAMPLE.includes(`gpu.${name}(`), name);
  }
  assert.ok(SYSTEM.includes(GPU_EXAMPLE));
});

test("the instructions' example of controls is one the page takes", () => {
  const schema = JSON.parse(read("../src/generated/chunkmirage.schema.json")) as Schema;
  const contacts = CARDS.find((c) => c.id === "contacts") as PipelineCard;
  const { items, errors } = replyControls(`Two sliders.\n${CONTROLS_EXAMPLE}\n`);
  assert.deepEqual(errors, []);
  assert.equal(items.length, 2);
  for (const item of items) assert.ok("control" in checkControl(contacts, schema, item), JSON.stringify(checkControl(contacts, schema, item)));
  assert.ok(SYSTEM.includes(CONTROLS_EXAMPLE));
});
