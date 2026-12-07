# Roadmap

chunkcast is a standalone viewer for volumes computed while you look at them, with
chunkmirage's browser engine (the npm package `chunkmirage`) as its backend. These are its
goals. Each says what works now and what remains. Items move out of this page, into the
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

What remains:

* **engine** User code on the GPU: array functions exported to ONNX, run as a stage of a
  view on WebGPU.
* **engine** The pointwise and filter ops as WebGPU compute shaders, each with a parity
  test against Python.
* Kernels written in WGSL, by the user or by the model, as an option beside Python. Not
  planned in the engine yet: its design notes give WGSL as a later option, and note that
  it has no scipy of its own.

## 2. Integration with LLMs

**Now: done for the code panel.** The chat (`src/chat.ts`, [Deep Chat](https://deepchat.dev))
asks a model the visitor picks for the Python of one layer, with the visitor's own key
(Claude, OpenAI, Gemini, OpenRouter, Mistral, DeepSeek, Groq, or Ollama with no key). Each
message carries the layer's axes, shape, dtype and chunks, and the code with its error or
output. The code of the reply goes into the editor and runs. The key stays in the page's
memory for the visit, and goes only to the provider picked.

What remains:

* A model in the loop: the model sees a screenshot of the viewer, changes the code or the
  sliders, and looks again.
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
the parameters of its ops.

What remains:

* **engine** Cards built from the schema: a form for each card's parameters, made from
  chunkmirage's JSON Schema, so a visitor edits the whole pipeline, not only the Python.

## 5. A code editor panel

**Now: done.** The code panel (`src/editor.ts`, CodeMirror) shows the Python the model
wrote, and the user can change it by hand: Python highlighting, line numbers, indenting,
and Ctrl+/ (⌘/ on a Mac) to comment lines out and in. A change runs a moment after it is
made. What the code prints shows under it, by level and chunk.

What remains: an editor for GPU kernels, once 1 gives them a language.
