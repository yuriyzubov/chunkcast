// A 3-D Gaussian filter on the GPU (WebGPU), as scipy.ndimage.gaussian_filter computes it
// inside a padded block: the same 1-D kernel (radius int(4 sigma + 0.5), scipy's truncate=4),
// one pass per axis, each pass shrinking its axis by the two radii, so the last pass leaves
// the chunk without its halo and no edge mode is needed.

const SHADER = /* wgsl */ `
struct Pass { inY: u32, inX: u32, outZ: u32, outY: u32, outX: u32, stride: u32, taps: u32, rowLen: u32 }
@group(0) @binding(0) var<uniform> p: Pass;
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
@group(0) @binding(3) var<storage, read> w: array<f32>;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x + g.y * p.rowLen;
  if (i >= p.outZ * p.outY * p.outX) { return; }
  let x = i % p.outX;
  let y = (i / p.outX) % p.outY;
  let z = i / (p.outX * p.outY);
  let base = (z * p.inY + y) * p.inX + x;  // the window's first voxel, along the pass's axis
  var s = 0.0;
  for (var k = 0u; k < p.taps; k++) { s += w[k] * src[base + k * p.stride]; }
  dst[i] = s;
}`;

/** scipy's radius for a Gaussian of this sigma (truncate=4). */
export const radius = (sigma: number) => Math.floor(4 * sigma + 0.5);

/** scipy's 1-D Gaussian weights for this sigma, summing to 1. */
export function weights(sigma: number): Float32Array {
  const r = radius(sigma);
  const w = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / sigma) ** 2));
  const sum = w.reduce((a, b) => a + b, 0);
  return Float32Array.from(w, (v) => v / sum);
}

/** How long each part of one run took, in ms. */
export interface Parts { toGpu: number; shader: number; fromGpu: number; intoArray: number }

/** The buffers and passes for one sigma and one chunk size, made once and run many times. */
export class GpuGaussian {
  readonly r: number;
  readonly padded: number;
  private readonly bufs: GPUBuffer[] = [];
  private readonly input: GPUBuffer;
  private readonly output: GPUBuffer;
  private readonly readback: GPUBuffer;
  private readonly groups: { bind: GPUBindGroup; x: number; y: number }[] = [];

  constructor(private readonly device: GPUDevice, private readonly pipeline: GPUComputePipeline, sigma: number, readonly n: number) {
    this.r = radius(sigma);
    const P = n + 2 * this.r;
    this.padded = P;
    const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const buf = (size: number, usage: number) => { const b = device.createBuffer({ size, usage }); this.bufs.push(b); return b; };
    const w = weights(sigma);
    const wBuf = buf(w.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    device.queue.writeBuffer(wBuf, 0, w);
    // shapes (z, y, x) before and after each pass: x shrinks first, then y, then z
    const shapes = [[P, P, P], [P, P, n], [P, n, n], [n, n, n]];
    const data = shapes.map(([z, y, x], i) => (i === 0 || i === 3 ? null : buf(z * y * x * 4, storage)));
    this.input = buf(P ** 3 * 4, storage);
    this.output = buf(n ** 3 * 4, storage);
    data[0] = this.input;
    data[3] = this.output;
    this.readback = buf(n ** 3 * 4, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    for (let pass = 0; pass < 3; pass++) {
      const [, inY, inX] = shapes[pass];
      const [outZ, outY, outX] = shapes[pass + 1];
      const stride = [1, inX, inY * inX][pass];
      const count = Math.ceil((outZ * outY * outX) / 256);
      const x = Math.min(count, 65535);
      const y = Math.ceil(count / x);
      const u = buf(32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(u, 0, new Uint32Array([inY, inX, outZ, outY, outX, stride, w.length, x * 256]));
      const bind = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [u, data[pass]!, data[pass + 1]!, wBuf].map((buffer, binding) => ({ binding, resource: { buffer } })),
      });
      this.groups.push({ bind, x, y });
    }
  }

  /** Filters `src` (the padded block, P³ float32 in C order) into the array `dst` gives (the
   * chunk, n³), waiting for the GPU after each part so each is timed alone. `dst` is asked
   * for only at the end: a view of Pyodide's memory, taken before an await, can be left
   * detached if that memory grows. */
  async run(src: Float32Array, dst: () => Float32Array): Promise<Parts> {
    const q = this.device.queue;
    let t = performance.now();
    const lap = () => { const now = performance.now(); const d = now - t; t = now; return d; };
    q.writeBuffer(this.input, 0, src);
    await q.onSubmittedWorkDone();
    const toGpu = lap();
    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipeline);
    for (const g of this.groups) { pass.setBindGroup(0, g.bind); pass.dispatchWorkgroups(g.x, g.y); }
    pass.end();
    q.submit([enc.finish()]);
    await q.onSubmittedWorkDone();
    const shader = lap();
    const copy = this.device.createCommandEncoder();
    copy.copyBufferToBuffer(this.output, 0, this.readback, 0, this.n ** 3 * 4);
    q.submit([copy.finish()]);
    await this.readback.mapAsync(GPUMapMode.READ);
    const fromGpu = lap();
    dst().set(new Float32Array(this.readback.getMappedRange()));
    this.readback.unmap();
    const intoArray = lap();
    return { toGpu, shader, fromGpu, intoArray };
  }

  destroy() { for (const b of this.bufs) b.destroy(); }
}

/** The compute pipeline, made once per device. */
export function gaussianPipeline(device: GPUDevice): GPUComputePipeline {
  return device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code: SHADER }), entryPoint: "main" } });
}
