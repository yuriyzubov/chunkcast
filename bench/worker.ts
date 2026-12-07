// The measurement, in a worker as the engine's Pyodide workers are: for each sigma, one
// padded block (seeded) through (a) scipy.ndimage.gaussian_filter in Pyodide, (b) Python in
// Pyodide calling the WebGPU filter on its numpy arrays, and (c) the WebGPU filter alone on a
// JavaScript array. Every run is kept; b's and c's results are checked against a's.
import { GpuGaussian, gaussianPipeline, radius, type Parts } from "./gaussian";

const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.28.3/full/";  // the engine's version

export interface RunRequest { sigmas: number[]; n: number; warmup: number; repeats: number }
export interface Point {
  sigma: number; radius: number; padded: number; option: "a" | "b" | "c";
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
  const pipeline = gaussianPipeline(device);

  log("Loading Pyodide, numpy and scipy…");
  const mod = await import(/* @vite-ignore */ `${PYODIDE}pyodide.mjs`);
  const py = await mod.loadPyodide({ indexURL: PYODIDE });
  await py.loadPackage(["numpy", "scipy"]);
  py.runPython("import numpy as np\nfrom scipy.ndimage import gaussian_filter\nfrom time import perf_counter");

  let current!: GpuGaussian;
  let lastParts!: Parts;
  // what option b's Python calls: the filter on its numpy arrays, read and written in place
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

  const points: Point[] = [];
  const total = req.warmup + req.repeats;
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

    const a: number[] = [];
    for (let i = 0; i < total; i++) {
      const ms = py.runPython("t = perf_counter(); res = gaussian_filter(block, sigma); (perf_counter() - t) * 1000");
      if (i >= req.warmup) a.push(ms);
    }
    log(`  a, Pyodide alone: median ${median(a).toFixed(1)} ms`);
    points.push({ sigma, radius: r, padded: P, option: "a", runs_ms: a });

    const b: number[] = [], bParts: (Parts & { python: number })[] = [];
    for (let i = 0; i < total; i++) {
      const ms = await py.runPythonAsync("import gpu\nt = perf_counter(); await gpu.gaussian(block, out_b); (perf_counter() - t) * 1000");
      if (i < req.warmup) continue;
      b.push(ms);
      const p = lastParts;
      bParts.push({ ...p, python: ms - (p.toGpu + p.shader + p.fromGpu + p.intoArray) });
    }
    log(`  b, Pyodide + GPU: median ${median(b).toFixed(1)} ms`);

    const c: number[] = [], cParts: Parts[] = [];
    for (let i = 0; i < total; i++) {
      const t = performance.now();
      const p = await current.run(srcC, () => outC);
      const ms = performance.now() - t;
      if (i >= req.warmup) { c.push(ms); cParts.push(p); }
    }
    log(`  c, GPU alone: median ${median(c).toFixed(1)} ms`);

    // b and c against a, on the chunk (the block without its halo)
    py.runPython("ref = res[h:-h, h:-h, h:-h]");
    const errB = py.runPython("float(np.abs(out_b - ref).max())");
    py.globals.set("out_c_js", outC);
    const errC = py.runPython(`float(np.abs(np.frombuffer(out_c_js.to_bytes(), np.float32).reshape((${req.n},) * 3) - ref).max())`);
    log(`  largest difference from scipy: b ${errB.toExponential(1)}, c ${errC.toExponential(1)}`);
    points.push({ sigma, radius: r, padded: P, option: "b", runs_ms: b, parts: bParts, max_abs_error: errB });
    points.push({ sigma, radius: r, padded: P, option: "c", runs_ms: c, parts: cParts, max_abs_error: errC });
    current.destroy();
  }
  return {
    question: "For one chunk, how long does each option take, and how does the time change as the kernel becomes heavier?",
    date: new Date().toISOString(),
    browser: navigator.userAgent,
    gpu, pyodide: py.version, threads: navigator.hardwareConcurrency,
    chunk: req.n, halo: "int(4 sigma + 0.5), scipy's truncate=4", dtype: "float32", seed: 0,
    warmup: req.warmup, repeats: req.repeats,
    note: "b and c wait for the GPU after each part (to GPU, shader, from GPU) so each part is timed alone",
    points,
  };
}

function median(v: number[]) { const s = [...v].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; }

onmessage = async ({ data }: MessageEvent<RunRequest>) => {
  try { post({ type: "done", result: await measure(data) }); }
  catch (e) { post({ type: "error", text: e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e) }); }
};
