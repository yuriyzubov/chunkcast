// The code panel's lines on how a view's chunks were made: per level, full resolution first,
// where the Python ran, and medians (a slow first chunk does not move them).
import { test } from "node:test";
import assert from "node:assert/strict";
import { timingLines } from "../src/timing.ts";

const t = (view: string, level: number, readMs: number, computeMs: number, device: "webgpu" | "cpu" = "webgpu") =>
  ({ view, level, at: [0, 0, 0], readMs, computeMs, device });

test("one line per level of the view, full resolution first, with medians", () => {
  const timings = [
    t("blobs~2", 1, 20, 4), t("blobs~2", 0, 40, 900), t("blobs~2", 0, 30, 12), t("blobs~2", 0, 50, 14),
    t("blobs", 0, 1, 1), // the view as served before the edit: not this one
  ];
  assert.deepEqual(timingLines(timings, "blobs~2"), [
    "full resolution: 3 chunks · GPU · read 40 ms · Python 14 ms",
    "level 1: 1 chunk · GPU · read 20 ms · Python 4.0 ms",
  ]);
});

test("where some chunks ran on the CPU it says how many; a source computed here has no read", () => {
  const timings = [t("bulb", 0, 0, 2.5, "cpu"), t("bulb", 0, 0, 3.5), t("bulb", 0, 0, 30, "cpu")];
  assert.deepEqual(timingLines(timings, "bulb"), ["full resolution: 3 chunks · GPU 1, CPU 2 · Python 3.5 ms"]);
  assert.deepEqual(timingLines(timings, "other"), []);
});
