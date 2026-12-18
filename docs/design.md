# Design

The decisions behind chunkcast and the order in which it is built. The goals are in the
[roadmap](roadmap.md). Work marked **engine** lands in
[chunkmirage](https://github.com/JaneliaSciComp/chunkmirage)'s browser engine (`web/engine`)
and reaches chunkcast as a new version of the npm package `chunkmirage`.

## Kernels on the GPU

### The options

A kernel is the code that computes one chunk: the `apply(block, ...)` of the code panel.
Four ways to run one were weighed:

| option | what the LLM or the user writes | where it runs | fits the live loop (edit, run, see, fix) |
| --- | --- | --- | --- |
| 1. Pyodide | Python with numpy, scipy, scikit-image | CPU | yes: what chunkcast does now |
| 2. WGSL | a WebGPU compute shader | GPU | yes: the browser compiles it in well under a second, and its errors name lines |
| 3. ONNX | PyTorch, exported to an `.onnx` file | GPU | no: the export needs PyTorch, which neither Pyodide nor a static site has |
| 4. Pyodide + GPU | Python, whose heavy calls run shaders written in advance | GPU and CPU | yes |

ONNX stays the way to run trained models (the engine's `onnxStage`), exported once, not
written in a conversation.

### Decision: option 4 now, option 2 later

Option 4 first, because:

* The LLM keeps writing Python, which it writes well, and keeps scipy for the steps that
  have no shader.
* The shaders are written once, carefully, with tests against scipy, not in each
  conversation.
* chunkmirage's server already works this way with CuPy (`chunkmirage.gpu`: `array_module`,
  `ndimage`, `host`, so one piece of code takes a numpy or a CuPy array). A browser module
  with the same calls lets one `apply` run in the page and on a server.

Option 2 later, for kernels that no shader written in advance does, and for speed. One
shader that does all the steps of a kernel copies the chunk to the GPU once and back once,
needs no Python, and has no copy out of Pyodide's memory:

```
 option 4:  ↑copy │ gaussian │ step 2 │ ↓copy │ threshold (numpy, CPU)
 option 2:  ↑copy │ gaussian + step 2 + threshold │ ↓copy
            ↑copy = CPU to GPU, ↓copy = GPU to CPU
```

The first step measured it (see [Step 1: the measurement](#step-1-the-measurement)): for a
filter of one step, option 2 is only 0.4 to 0.8 ms faster than option 4, so option 2 is
for kernels that no shader does, not for speed.

### What option 4 needs

* **An array that stays on the GPU.** `gpu.to_device(block)` copies a block to the GPU once;
  the calls on it return arrays that stay there; `gpu.host(a)` (or returning it from
  `apply`) copies it back once. Copying around every call would cost more than most
  kernels gain.
* **`apply` that can wait for the GPU** (**engine**). The worker calls the Python pipeline
  synchronously (`py.globals.get("compute")(...)` in `web/engine/src/pyworker.ts`), and a GPU
  result comes back asynchronously (`GPUBuffer.mapAsync`). Decided: Pyodide's JSPI
  (JavaScript Promise Integration). The worker calls the pipeline with `callPromising`, and
  the GPU module waits with `pyodide.ffi.run_sync`, so `apply`, `fused.py`, the `python` op
  and the server stay synchronous, and code written for the GPU reads as CuPy code does.
  The other way, a coroutine (`async def apply`, each GPU call awaited), would change
  `fused.py`, the op and the server, and put an `await` before every GPU call. JSPI is in
  Chrome and Edge 137, Firefox 153 and Safari 27; without it the GPU calls run on the CPU.
  Pyodide 0.28 marks `callPromising` experimental: the engine's test of it catches a change.
  The check before the decision is in [Step 2: the JSPI check](#step-2-the-jspi-check).
* **A GPU device per worker.** Each Pyodide worker opens its own `GPUDevice`; the workers
  share one GPU, so each needs a share of its memory.
* **The same calls without a GPU.** Without WebGPU, `gpu.to_device` returns the numpy array and
  `gpu.ndimage` is `scipy.ndimage`, so code written for the GPU runs on every browser, on the
  CPU.
* **A first set of shaders**, chosen from what the measurement and the demos need (a
  Gaussian filter first), each with a test against scipy on seeded data.

### Option 2, later

A `wgsl` op in the engine (**engine**), beside the `python` op, with the same `#halo`,
`#output` and `#uicontrol` lines: it is computed at every level, and a share link carries it
as it carries Python. Running kernels is the engine's work, as for every other op.

(A stage of chunkcast's own, through `Engine.serveStages`, needs no engine change, but a
staged view has one resolution level until the engine downsamples staged views, and it puts
computation in the viewer.)

chunkcast's side: the editor gets a WGSL mode, the chat gets the shader's bindings in its
instructions, and compile errors (`GPUShaderModule.getCompilationInfo`, by line) go back to
the chat as Python's errors do now.

## Build order

1. **Measure** (chunkcast). On the same chunk: (a) Pyodide alone, `scipy.ndimage`; (b)
   option 4, Pyodide with a shader written in advance, its copies counted; (c) option 2,
   one WGSL shader from JavaScript. Time per chunk, split into copies and compute. If (b)
   does not beat (a) for heavy kernels, the plan is reconsidered before step 2. The run, its
   data and its figures are agreed before it starts.
2. **`apply` that waits for the GPU** (**engine**): JSPI, with a test in Node.
3. **The browser GPU module** (**engine**): `to_device`, `host`, the first shaders under
   `ndimage`, the CPU fallback, tests against scipy.
4. **chunkcast uses it**, in two parts: (a) the chat's instructions list the GPU calls;
   (b) the code panel shows where each chunk ran (GPU or CPU) and its time, which needs each
   chunk's time and device from the engine (**engine**).
5. **Parameter forms from the schema** (chunkcast): a form for each card's parameters, from
   `chunkmirage/schema.json`, which chunkcast already imports; then the page's state in its
   address, and the chat adds controls over the parameters, checked against the same schema
   and kept in that state.
6. **Option 2**: the `wgsl` op (**engine**), then its editor mode and chat instructions
   (chunkcast).

Not in this order yet: the LLM seeing a screenshot of the viewer with each message (the
[roadmap](roadmap.md#2-integration-with-llms), goal 2). It stays on the roadmap and is
planned later.

### Step 1: the measurement

Done 2026-12-07, in Chrome 157 on an Apple GPU (Metal 3): a 128³ float32 chunk with a halo
of 4 sigma through a Gaussian filter, sigma 0.5 to 16
([results](../bench/out/RESULTS.md), the page and its data in [bench/](../bench/)). The
GPU's results agree with scipy to within 5e-7.

* Option 4 is faster than Pyodide alone at every sigma: 4.6 times at sigma 0.5 (3.7 against
  17 ms per chunk), 115 times at sigma 16 (18 ms against 2.1 s). So step 2 goes ahead.
* The Python call costs 0.1 to 0.2 ms, and option 4 is 0.4 to 0.8 ms slower than option 2.
* At sigma 16 the copy to the GPU is the largest part (9.8 of 18.5 ms): the block with its
  halo is 256³, eight times the chunk. Arrays must stay on the GPU between calls.

One GPU only, a kernel of one step, and the time to read and decode a chunk not counted.

### Step 2: the JSPI check

Done 2026-12-07, the same browser and GPU ([results](../bench/out/RESULTS.md#step-2-check-run_sync-jspi-against-await)):
option b's Python waiting for the GPU with `run_sync` (JSPI) or with `await`. `run_sync`
works, agrees with scipy, and costs the same: the medians differ by less than 1 ms, both
ways, within the spread of the runs. So JSPI was chosen.

### Step 3: the browser GPU module

Decided 2026-12-07:

* **The names are `chunkmirage.gpu`'s**, the module a server's CuPy code already uses:
  `gpu.to_device(block)`, `gpu.ndimage(a)` and `gpu.host(a)`. One `apply` then runs on
  WebGPU in the page, on CuPy on a server, and on numpy elsewhere. The call is `to_device`,
  not `device`, because `gpu.device()` already names the server's CUDA device. The arrays are
  float32, as the shaders are.
* **CI tests the shaders without a GPU.** Headless Chromium has a WebGPU adapter in
  software (SwiftShader, with `--enable-unsafe-webgpu --use-webgpu-adapter=swiftshader`),
  so the engine's browser tests compare each shader with scipy, for every edge mode, in CI.
  A real GPU is needed only to measure speed.
* **The first shaders are the separable filters**: `correlate1d`, `gaussian_filter1d`,
  `gaussian_filter` (order 0), `uniform_filter1d` and `uniform_filter`, all one 1-D
  correlation along an axis.

### Step 4a: the chat and the GPU

Decided 2026-12-14:

* **The instructions live in `src/prompt.ts`**, apart from the chat, which loads Deep Chat.
  A test in Node then compares the GPU calls they name with the engine installed: the
  filters of `chunkmirage_contrib.webgpu`, and `to_device`, `ndimage` and `host`. An engine
  with other filters fails the test until the instructions name them.
* **Each message says whether the browser has a GPU**: WebGPU with an adapter, and JSPI. The
  page checks this once, as the workers do. The model writes the same GPU calls either way,
  because they run on the CPU without WebGPU.
* **The example in the instructions runs in the browser tests**, on WebGPU with SwiftShader
  and on the CPU.

### Step 4b: where each chunk ran, and its time

Decided 2026-12-14:

* **The engine measures, chunkcast shows.** A chunk is computed in an engine worker, so only
  the engine knows its Python's time and whether it used the GPU: `Engine.timings`
  (chunkmirage pull request #85). The worker measures inside its own turn, so a chunk's wait
  behind another one is not counted.
* **One line per level, with medians.** A view's first chunk also loads what its code
  imports (scipy, say), so a mean would be wrong for many chunks after it. The read time is
  left out for a source the page computes, which reads nothing.
* **The chat gets the same lines**, so the model can say whether the code or the network is
  the slow part.

### Step 5: the parameter panel

Decided 2026-12-14:

* **Two sources of controls**: the card's, there from the start, and the chat's, on request.
  The chat's are a list of controls (a view, an op, a parameter, a label and a range), not
  code: the page checks each against the schema, and nothing the model writes runs in the
  page, which holds the visitor's API key.
* **All parameters, too**: a field for every parameter, made from the schema, closed at
  first. It works without the chat, which needs a key, and shows what there is to ask for.
  The code that makes a field from the schema is the code that checks the chat's controls.
* **Fields follow the schema**: a slider only where it gives both ends (the schema often
  gives none: a threshold's `low`), an open end one step in; the python op gets none, as the
  code panel edits it.

Decided 2026-12-18, for the page's state in its address:

* **The address holds the state, as Neuroglancer's does**: the parameters changed from the
  card's, the Python, the code open, and Neuroglancer's state. A reload opens the page as it
  was, and the link to share is the address. It is rewritten a moment after each change,
  with no history entry for each.
* **The layers' sources are not kept.** They name the engine of one visit
  (`/virtual/<page>/...`, `<page>` new each time), so the viewer comes back as the card makes
  it, with the kept camera, layout and layers over it (by name; a layer of another kind now
  keeps only whether it shows). The views are computed again with the kept parameters, as a
  slider's change is.
* **The values are checked against the schema**, as typed ones are; a value it does not take
  is left out, and the status line says so.
* **Python from a reload runs; Python from a link waits for "Run it".** Python can send
  requests from the visitor's browser, as the visitor, so code from someone else is shown
  first. The page writes each state it puts in the address into the tab's `sessionStorage`
  too, which a reload keeps and a new tab does not have: an address equal to it is a reload.
  Python that came from a link and was not run stays shown and not run after a reload.

Decided 2026-12-18, for the chat's controls:

* **A control is data, checked as a typed value is**: its view, its op (by its index in the
  view, as a card's sliders name it, not the python op), its parameter, and both ends of a
  slider must be values the op takes. A number gets a slider, true or false a checkbox;
  choices, text and lists get none yet. One control per parameter: a new one over the same
  parameter takes the old one's place.
* **The model is told what it can ask for, and what was refused**: each message lists every
  op's parameters with their values now and what each takes, the controls added so far, and
  why the last ones were refused, once.
* **A link's controls show at once**, unlike its Python: they are checked, and run nothing.
* **The browser tests add controls through a hook on the page** (`addControls`), as a reply
  does: CI has no model. The example in the instructions is checked against the contacts demo
  in Node, so the instructions cannot show a control the page refuses.

## Open questions

* Each Pyodide worker opens its own `GPUDevice`, and nothing yet divides the GPU's memory
  between them.
