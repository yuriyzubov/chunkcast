// How the engine's workers made a view's chunks (Engine.timings), as the code panel shows it:
// one line per level, full resolution first, with where the Python ran and the medians of
// the time to read each chunk's input and of its Python's time. Medians, not means: a
// view's first chunk also loads what its code imports (scipy, say), and would count for
// many otherwise.
import type { ChunkTiming } from "chunkmirage";

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const ms = (x: number) => `${x < 10 ? x.toFixed(1) : Math.round(x)} ms`;

/** The lines for view `view` (as served), from `timings` (any views'). */
export function timingLines(timings: readonly ChunkTiming[], view: string): string[] {
  const levels = new Map<number, ChunkTiming[]>();
  for (const t of timings) if (t.view === view) levels.set(t.level, [...(levels.get(t.level) ?? []), t]);
  return [...levels.keys()].sort((a, b) => a - b).map((level) => {
    const ts = levels.get(level)!, gpu = ts.filter((t) => t.device === "webgpu").length;
    const where = gpu === ts.length ? "GPU" : gpu === 0 ? "CPU" : `GPU ${gpu}, CPU ${ts.length - gpu}`;
    const read = ts.some((t) => t.readMs > 0) ? ` · read ${ms(median(ts.map((t) => t.readMs)))}` : "";  // none for a source computed here
    return `${level ? `level ${level}` : "full resolution"}: ${ts.length} chunk${ts.length === 1 ? "" : "s"} · ${where}${read}`
      + ` · Python ${ms(median(ts.map((t) => t.computeMs)))}`;
  });
}
