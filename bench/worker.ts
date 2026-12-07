// The measurement, in a worker as the engine's Pyodide workers are: for each sigma, one
// padded block (seeded) through (a) scipy.ndimage.gaussian_filter in Pyodide, (b) Python in
// Pyodide awaiting the WebGPU filter on its numpy arrays (a coroutine), (b-sync) the same
// call waited for with pyodide.ffi.run_sync (JSPI), and (c) the WebGPU filter alone on a
// JavaScript array. A run measures the options its request names. Every run is kept; the
// GPU's results are checked against scipy's.
import { GpuGaussian, gaussianPipeline, radius, type Parts } from "./gaussian";

const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.28.3/full/";  // the engine's version

export type Option = "a" | "b" | "b-sync" | "c";
export interface RunRequest { name: string; question: string; options: Option[]; sigmas: number[]; n: number; warmup: number; repeats: number }
export interface Point {
  sigma: number; radius: number; padded: number; option: Option;
  runs_ms: number[];
  parts?: (Parts & { python?: number })[];
  max_abs_error?: number;
}
export type FromWorker =
  | { type: "log"; text: string }
  | { type: "done"; result: Record<string, unknown> }
  | { type: "error"; text: string };

const post = (m: FromWorker) => postMessage(m);
const log = (text: string) => post({ type: "log", text });
const NAMES: Record<Option, string> = { a: "Pyodide alone", b: "Pyodide + GPU, await", "b-sync": "Pyodide + GPU, run_sync", c: "GPU alone" };

async function measure(req: RunRequest) {
  if (!navigator.gpu) throw new Error("this browser has no WebGPU in workers (chrome://gpu shows why)");
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("no WebGPU adapter");
  const device = await adapter.requestDevice({
    requiredLimits: { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize },
  });
  const info = adapter.info;
  const gpu = { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description };
  log(`GPU: ${[gpu.vendor, gpu.architecture, gpu.description].filter(Boolean).join(" ") || "unnamed adapter"}`);
  const jspi = typeof (WebAssembly as any).Suspending === "function";
  log(`JSPI (WebAssembly.Suspending): ${jspi ? "yes" : "no"}`);
  if (req.options.includes("b-sync") && !jspi) throw new Error("this browser has no JSPI, so run_sync cannot work here");
  const pipeline = gaussianPipeline(device);

  log("Loading Pyodide, numpy and scipy…");
  const mod = await import(/* @vite-ignore */ `${PYODIDE}pyodide.mjs`);
  const py = await mod.loadPyodide({ indexURL: PYODIDE });
  await py.loadPackage(["numpy", "scipy"]);
  py.runPython(`
import numpy as np
from scipy.ndimage import gaussian_filter
from time import perf_counter
from pyodide.ffi import run_sync

def time_sync():
    """Option b-sync: the GPU call waited for as a synchronous call is, as an apply would."""
    t = perf_counter()
    run_sync(gpu.gaussian(block, out_b))
    return (perf_counter() - t) * 1000
`);  // time_sync finds gpu, registered and imported below, when it runs

  let current!: GpuGaussian;
  let lastParts!: Parts;
  // what options b and b-sync call from Python: the filter on its numpy arrays, read and written in place
  py.registerJsModule("gpu", {
    gaussian: async (block: any, out: any) => {
      const src = block.getBuffer("f32");
      const kept = out.copy();  // Pyodide may release its own proxy of out before this resolves
      let dst: any;
      try {
        lastParts = await current.run(src.data, () => (dst = kept.getBuffer("f32")).data);
      } finally { src.release(); dst?.release(); kept.destroy(); }
    },
  });
  py.runPython("import gpu");
  const timeSync = py.globals.get("time_sync");

  const points: Point[] = [];
  const total = req.warmup + req.repeats;
  const only = (o: Option) => req.options.includes(o);
  for (const sigma of req.sigmas) {
    const r = radius(sigma), P = req.n + 2 * r;
    log(`sigma ${sigma}: block ${P}³ (halo ${r}), chunk ${req.n}³`);
    py.globals.set("sigma", sigma);
    py.globals.set("h", r);
    py.runPython(`block = np.random.default_rng(0).random((${P},) * 3, dtype=np.float32)\nout_b = np.empty((${req.n},) * 3, np.float32)`);
    const view = py.globals.get("block").getBuffer("f32");
    const srcC = view.data.slice() as Float32Array;
    view.release();
    const outC = new Float32Array(req.n ** 3);
    current = new GpuGaussian(device, pipeline, sigma, req.n);
    const at = { sigma, radius: r, padded: P };
    const done = (option: Option, runs: number[], extra: Partial<Point> = {}) => {
      log(`  ${option}, ${NAMES[option]}: median ${median(runs).toFixed(1)} ms`);
      points.push({ ...at, option, runs_ms: runs, ...extra });
    };
    // b's and b-sync's result against scipy's, on the chunk (the block without its halo)
    const errB = () => py.runPython("float(np.abs(out_b - ref).max())") as number;

    if (only("a")) {
      const a: number[] = [];
      for (let i = 0; i < total; i++) {
        const ms = py.runPython("t = perf_counter(); res = gaussian_filter(block, sigma); (perf_counter() - t) * 1000");
        if (i >= req.warmup) a.push(ms);
      }
      done("a", a);
    } else py.runPython("res = gaussian_filter(block, sigma)");  // the reference, untimed
    py.runPython("ref = res[h:-h, h:-h, h:-h]");

    for (const option of (["b", "b-sync"] as const).filter(only)) {
      const runs: number[] = [], parts: (Parts & { python: number })[] = [];
      py.runPython("out_b[...] = 0");
      for (let i = 0; i < total; i++) {
        const ms: number = option === "b"
          ? await py.runPythonAsync("t = perf_counter(); await gpu.gaussian(block, out_b); (perf_counter() - t) * 1000")
          : await timeSync.callPromising();
        if (i < req.warmup) continue;
        runs.push(ms);
        const p = lastParts;
        parts.push({ ...p, python: ms - (p.toGpu + p.shader + p.fromGpu + p.intoArray) });
      }
      done(option, runs, { parts, max_abs_error: errB() });
    }

    if (only("c")) {
      const c: number[] = [], cParts: Parts[] = [];
      for (let i = 0; i < total; i++) {
        const t = performance.now();
        const p = await current.run(srcC, () => outC);
        const ms = performance.now() - t;
        if (i >= req.warmup) { c.push(ms); cParts.push(p); }
      }
      py.globals.set("out_c_js", outC);
      const errC = py.runPython(`float(np.abs(np.frombuffer(out_c_js.to_bytes(), np.float32).reshape((${req.n},) * 3) - ref).max())`);
      done("c", c, { parts: cParts, max_abs_error: errC });
    }
    log(`  largest difference from scipy: ${points.filter((p) => p.sigma === sigma && p.max_abs_error !== undefined).map((p) => `${p.option} ${p.max_abs_error!.toExponential(1)}`).join(", ")}`);
    current.destroy();
  }
  return {
    question: req.question,
    date: new Date().toISOString(),
    browser: navigator.userAgent,
    gpu, jspi, pyodide: py.version, threads: navigator.hardwareConcurrency,
    chunk: req.n, halo: "int(4 sigma + 0.5), scipy's truncate=4", dtype: "float32", seed: 0,
    warmup: req.warmup, repeats: req.repeats, options: req.options,
    note: "the GPU options wait for the GPU after each part (to GPU, shader, from GPU) so each part is timed alone",
    points,
  };
}

function median(v: number[]) { const s = [...v].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; }

onmessage = async ({ data }: MessageEvent<RunRequest>) => {
  try { post({ type: "done", result: await measure(data) }); }
  catch (e) { post({ type: "error", text: e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e) }); }
};
