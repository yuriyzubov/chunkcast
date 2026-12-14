// The chat's instructions name the GPU calls the engine has: the filters of an array on the
// GPU, and gpu's to_device, ndimage and host, read from the engine's Python as installed. A new
// engine with other filters fails here until the instructions name them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GPU_EXAMPLE, GPU_FILTERS, SYSTEM } from "../src/prompt.ts";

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
