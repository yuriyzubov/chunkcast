# Roadmap

chunkcast is a standalone viewer for volumes computed while you look at them, with
chunkmirage's browser engine (the npm package `chunkmirage`) as its backend. These are its
goals. Each says what works now and what remains; the order of the work is in the
[design notes](design.md#build-order). Items move out of this page, into the
README or the docs, when they land; this page must not describe shipped features as future
work.

Work that belongs in the engine is marked **engine**: it lands in
[chunkmirage](https://github.com/JaneliaSciComp/chunkmirage) (see its
[roadmap](https://github.com/JaneliaSciComp/chunkmirage/blob/main/docs/roadmap.md), item 8)
and reaches chunkcast as a new version of the npm package.

## 1. Kernels on the GPU

**Now: partly.** The GPU runs the deformable registration solver (WebGPU compute shaders,
`chunkmirage/registration`, used by `register.html`), ONNX models through ONNX Runtime Web on
WebGPU, and the code panel's Python through chunkmirage's GPU module:

```python
a = gpu.to_device(block)                      # the chunk on the GPU, as float32
a = gpu.ndimage(a).gaussian_filter(a, sigma)  # a filter as a WebGPU shader
return gpu.host(a)                            # back as numpy
```

The GPU has the separable filters only: `gaussian_filter` (order 0), `gaussian_filter1d`,
`uniform_filter`, `uniform_filter1d` and `correlate1d`. Where the browser has no WebGPU, the
same calls run on the CPU with numpy and scipy. Under the code, one line per level says where
the chunks' Python ran (GPU or CPU), and the medians of the time to read a chunk's input and of
its Python's time (`src/timing.ts`, from the engine's `Engine.timings`). Both need a
chunkmirage newer than 0.1.0a8: until its release, chunkcast runs on an engine packed from
chunkmirage's main, and for the times from chunkmirage's open pull request #85.

What remains (the options and the order are in the [design notes](design.md#kernels-on-the-gpu)):

* **engine** Kernels written in WGSL, by the user or by the model, as a `wgsl` op beside the
  `python` op.

## 2. Integration with LLMs

**Now: done for the code panel.** The chat (`src/chat.ts`, [Deep
Chat](https://deepchat.dev)) asks a model the visitor picks for the Python of one layer,
with the visitor's own key (Claude, OpenAI, Gemini, OpenRouter, Mistral, DeepSeek, Groq, or
Ollama with no key). Each message carries the layer's axes, shape, dtype and chunks, whether
the browser has a GPU, and the code with its error, output and chunk times. The model's instructions
(`src/prompt.ts`) include the GPU calls (see 1). The code of the reply goes into the editor
and runs; the controls it lists go into the parameter panel (see 4). The key stays in the page's memory for the visit, and goes only to the provider
picked.

What remains:

* A model in the loop: each message carries a screenshot of the viewer, so the model sees
  what its code made, changes the code or the sliders, and looks again. Not in the build
  order yet.
* The model writes WGSL kernels, once the `wgsl` op exists (see 1).

## 3. Viewer of the compute on the fly

**Now: done.** The engine computes each chunk in web workers as Neuroglancer asks for it, at
every resolution level shown, and a service worker serves the result to a Neuroglancer
hosted on the same origin. The gallery (`index.html`) and the pages for pipelines, maps,
registration, stitching and tracking use it.

What remains: nothing for this goal alone. Its speed depends on 1.

## 4. A parameter panel for the model that is easy to change

**Now: done for the code panel.** `#uicontrol` lines in the Python (Neuroglancer's shader
syntax) become sliders and checkboxes under the code: `float` and `int` sliders, `bool`
checkboxes. `apply` gets each value by its name. The chat tells the model to write them, so
a new model comes with its own panel. A card's `controls` (`src/cards.ts`) give sliders over
the parameters of its ops. Under them, *All parameters* (closed at first) has a field for
each parameter of each op of the card's views, made from chunkmirage's JSON Schema
(`src/fields.ts`): a slider where the schema gives both ends, else a box, a checkbox or a
choice; an empty box is "none" where the op takes it. A value the schema does not allow is
marked and changes nothing; one it allows computes the view again, and a card's slider over
the same parameter follows it. The page keeps its state in its address, as Neuroglancer does
(`src/state.ts`): the parameters changed, the Python, the code open and the viewer's camera
and layers. A reload opens the page as it was, and *Copy link* copies the address. Python from
a link shows and runs when the visitor says so; Python this tab ran before a reload runs at
once.

The chat adds controls on request (`src/controls.ts`): each message lists the ops of the
card's views and their parameters, with their values now and what each takes, and the model
can reply with a ```` ```controls ```` block, a JSON list of controls (a view, an op, a parameter, a
label and a range). The page checks each against the schema before it shows it: a slider
for a number, a checkbox for true or false, under the card's sliders, with a button that
takes it away. A refused control is named on the status line and in the chat's next message.
The model writes no code for the panel. The controls are in the page's state, so a reload or
a link brings them back.

What remains:

* Choice lists among the chat's controls (an op's mode, say), as *All parameters* has.
* The same fields and controls on the map pages.

## 5. A code editor panel

**Now: done.** The code panel (`src/editor.ts`, CodeMirror) shows the Python the model
wrote, and the user can change it by hand: Python highlighting, line numbers, indenting,
and Ctrl+/ (⌘/ on a Mac) to comment lines out and in. A change runs a moment after it is
made. What the code prints shows under it, by level and chunk, and then how its chunks were
made, by level: on the GPU or the CPU, and how long reading and Python took.

What remains: an editor for GPU kernels, once 1 gives them a language.

## Tests in a browser

**Now: run in CI.** `e2e/` holds Playwright tests of the pages in headless Chromium
(`npm run e2e`): a demo's Python computes its chunks, a link's Python waits for JavaScript
with `run_sync`, and the chat's GPU example computes its chunks, on WebGPU in the project
`webgpu` (SwiftShader, a WebGPU adapter in software) and on the CPU in the project
`chromium`. They come from chunkmirage's viewer, whose engine tests stay in chunkmirage.

What remains: tests of the code panel's editor and of the chat.
