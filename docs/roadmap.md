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

**Now: partly.** The GPU runs fixed engine code only: the deformable registration solver
(WebGPU compute shaders, `chunkmirage/registration`, used by `register.html`) and ONNX
models through ONNX Runtime Web on WebGPU. The Python that the code panel runs, the user's
own kernel, runs in Pyodide on the CPU.

What remains (the options and the order are in the [design notes](design.md#kernels-on-the-gpu)):

* A measurement: Pyodide alone, Pyodide with a shader written in advance, and one WGSL
  shader, on the same chunk.
* **engine** `apply` that can wait for the GPU.
* **engine** A browser GPU module for Python: arrays that stay on the GPU, filters as WebGPU
  shaders written in advance, and the same calls on the CPU without WebGPU.
* **engine** Kernels written in WGSL, by the user or by the model, as a `wgsl` op beside the
  `python` op.

## 2. Integration with LLMs

**Now: done for the code panel.** The chat (`src/chat.ts`, [Deep Chat](https://deepchat.dev))
asks a model the visitor picks for the Python of one layer, with the visitor's own key
(Claude, OpenAI, Gemini, OpenRouter, Mistral, DeepSeek, Groq, or Ollama with no key). Each
message carries the layer's axes, shape, dtype and chunks, and the code with its error or
output. The code of the reply goes into the editor and runs. The key stays in the page's
memory for the visit, and goes only to the provider picked.

What remains:

* A model in the loop: each message carries a screenshot of the viewer, so the model sees
  what its code made, changes the code or the sliders, and looks again. Not in the build
  order yet.
* The model writes GPU kernels (see 1), not only Python.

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
the same parameter follows it.

What remains:

* The chat adds controls: each message carries the views' ops and their parameters, and the
  model can reply with a list of controls (sliders, checkboxes) over them, which the page
  checks against the schema before it shows them. The model writes no code for the panel.
* The controls in the share link, as the Python is now.
* The same fields on the map pages.

## 5. A code editor panel

**Now: done.** The code panel (`src/editor.ts`, CodeMirror) shows the Python the model
wrote, and the user can change it by hand: Python highlighting, line numbers, indenting,
and Ctrl+/ (⌘/ on a Mac) to comment lines out and in. A change runs a moment after it is
made. What the code prints shows under it, by level and chunk.

What remains: an editor for GPU kernels, once 1 gives them a language.

## Tests in a browser

**Now: written, not run yet.** `e2e/` holds Playwright tests of the pages in headless
Chromium: a demo's Python computes its chunks, and a link's Python waits for JavaScript with
`run_sync`. They come from chunkmirage's viewer, whose engine tests stay in chunkmirage.

What remains:

* Run them, in CI too, once chunkcast installs the engine: from the packed engine attached
  to a chunkmirage release.
* Tests of the code panel's editor and of the chat.
