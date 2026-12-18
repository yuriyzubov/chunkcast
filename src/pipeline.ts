// The pipeline page: one demo of the gallery (cards.ts), its views computed and served by
// the browser engine (engine.ts) as OME-Zarr, and shown in Neuroglancer.
import { CARDS, type CardLayer, type PipelineCard, pythonInput, pythonViews, type Timeline } from "./cards";
import { checkControl, paramsContext, type ChatControl } from "./controls";
import { codeEditor } from "./editor";
import { check, opFields, shown, type Field, type Schema } from "./fields";
import { changedParams, pythonOps, readState, restoreParams, viewerKept, viewerRestored, writeState, type PageState } from "./state";
import { timingLines } from "./timing";
import { Engine, TO_SECONDS, type Control, type StoreStats, type ViewAxis } from "chunkmirage";
import schema from "chunkmirage/schema.json";

const TO_METRES: Record<string, number> = { nanometer: 1e-9, nm: 1e-9, micrometer: 1e-6, um: 1e-6, millimeter: 1e-3, meter: 1, m: 1 };
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const engine = new Engine(showCounts);

/** Whether `gpu.to_device` puts a block on the GPU in this browser (WebGPU with an adapter,
 * and JSPI for apply to wait for it), as the chat tells its model; null until known. */
let gpuHere: boolean | null = null;
void (async () => {
  const gpu = "Suspending" in WebAssembly ? navigator.gpu : undefined;
  gpuHere = Boolean(await gpu?.requestAdapter().catch(() => null));
})();

function status(text: string) { $("state").textContent = text; }
/** The served view whose chunk failed last, if one did (read afresh: a worker sets it). */
function failedView(): string | null { return engine.failure?.view ?? null; }
function showCounts() {
  const c = engine.counts;
  $("counts").textContent = `Chunks computed here: ${c.computed} · computing ${engine.running} · waiting ${engine.waiting}`
    + ` · given up by the viewer before their turn: ${c.dropped}${c.failed ? ` · failed ${c.failed}` : ""}`;
  const f = engine.failure;  // a chunk of the view whose Python is open failed: say why there
  if (f && coding && f.view === served[coding]) showError(f.message);
  // what its Python printed, full resolution first, then each coarser level (and chunk,
  // where a level has several): the code runs on every level the viewer shows
  const now = coding ? served[coding] : undefined;
  const out = (now ? engine.printed.filter((p) => p.view === now) : []).slice(-12)
    .sort((a, b) => a.level - b.level || String(a.at).localeCompare(String(b.at)));
  $("code-output").hidden = !out.length;
  $("code-output").textContent = out.map((p) => `${p.level ? `level ${p.level}` : "full resolution"}`
    + `${p.at.some(Boolean) ? ` (chunk at ${p.at.join(", ")})` : ""}: ${p.print}`).join("\n");
  // how its chunks were made: on the GPU or the CPU, and how long reading and Python took
  const made = now ? timingLines(engine.timings, now) : [];
  $("code-timing").hidden = !made.length;
  $("code-timing").textContent = made.join("\n");
}

function shader(l: CardLayer, range: [number, number]): string {
  const c = l.colour ?? "#ffffff";
  const alpha = l.alpha ?? 1;
  return `#uicontrol invlerp normalized(range=[${range[0]}, ${range[1]}])\n#uicontrol vec3 colour color(default="${c}")\n`
    + (alpha < 1
      ? `void main() { float v = normalized(); emitRGBA(vec4(colour * v, v * ${alpha.toFixed(3)})); }\n`
      : "void main() { emitRGB(colour * normalized()); }\n");
}

/** Neuroglancer's [scale, unit] for an axis: lengths in metres, times in seconds, anything
 * else (degrees of latitude, say) unitless. */
function dimension(a: ViewAxis, voxel: number): [number, string] {
  if (a.unit in TO_METRES) return [voxel * TO_METRES[a.unit], "m"];
  if (a.unit in TO_SECONDS) return [voxel * TO_SECONDS[a.unit], "s"];
  return [voxel, ""];
}

/** A view's source for Neuroglancer: as precomputed when it passes stored levels through
 * (Neuroglancer then reads those as it would the volume itself), else as OME-Zarr. */
const layerUrl = (view: string) => engine.passesThrough(view) ? `precomputed://${engine.precomputedUrl(view)}` : `zarr3://${engine.url(view)}`;

async function viewerState(card: PipelineCard) {
  const first = engine.sources[Object.keys(card.views)[0]], l0 = first.levels[0];
  const order = [2, 1, 0];  // shown x, y, z: the last axis across
  const names = order.map((a) => first.axes[a].name);
  const dims = Object.fromEntries(order.map((a) => [first.axes[a].name, dimension(first.axes[a], l0.voxel[a])]));
  const layers = await Promise.all(card.layers.map(async (l) => {
    const source = l.view ? layerUrl(l.view) : l.url!;
    const hidden = l.visible === false ? { visible: false } : {};
    if (l.type === "mesh") {  // the view's surface: chunkmirage's mesh layout, segment 1
      return {
        type: "segmentation", name: l.name, source: `precomputed://${engine.url(l.view!)}mesh`, segments: ["1"], ...hidden,
        ...(l.colour ? { segmentDefaultColor: l.colour } : {}), ...(l.detail ? { meshRenderScale: l.detail } : {}),
      };
    }
    if (l.type === "segmentation") {
      return { type: "segmentation", name: l.name, source, selectedAlpha: l.alpha ?? 0.9, ...(l.colour ? { segmentDefaultColor: l.colour } : {}), ...hidden };
    }
    let range = l.range;
    if (!range && l.percentiles && l.view) range = (await engine.sample(l.view, l.percentiles)) as [number, number];
    const glsl = l.shader ?? (range ? shader(l, range) : undefined);
    // a view with a channel axis (its ops add one): the shader's channels, c^, then the
    // view's axes in its own order (Neuroglancer maps them by position)
    const own = l.view ? engine.sources[l.view] : first;
    const channelled = l.channels
      ? { url: source, transform: { outputDimensions: { "c^": [1, ""], ...Object.fromEntries(own.axes.map((a, i) => [a.name, dimension(a, own.levels[0].voxel[i])])) } } }
      : source;
    return {
      type: "image", name: l.name, source: channelled, ...hidden,
      ...(glsl ? { shader: glsl } : {}),
      ...(l.additive ? { blend: "additive" } : {}),
      ...(l.volume ? { volumeRendering: "on" } : {}),
      ...(l.samples ? { volumeRenderingDepthSamples: l.samples } : {}),
      ...(l.gain !== undefined ? { volumeRenderingGain: l.gain } : {}),
    };
  }));
  const main = document.querySelector("main")!;
  const zoom = card.zoom * dims[names[0]][0] / Math.min(...Object.values(dims).map((d) => d[0]));
  return {
    // the viewer's position is physical, in voxels: the source's origin is part of it
    dimensions: dims, position: order.map((a) => card.position[a] + 0.5 + l0.origin[a] / l0.voxel[a]),
    // Neuroglancer counts zoom in the smallest scale among the dimensions, whatever their
    // units (a day in seconds beside 0.01 degrees, say): the card's is in voxels of x
    displayDimensions: names, crossSectionScale: zoom,
    ...(card.layouts?.includes("3d") ? { projectionScale: zoom * 900, ...(card.turn ? { projectionOrientation: card.turn } : {}) } : {}),  // the 3-D panel's height, the same voxels
    ...(card.orientation ? { crossSectionOrientation: card.orientation } : {}),
    ...(card.playback ? { velocity: { [card.playback.axis]: { velocity: card.playback.velocity, atBoundary: "stop", paused: true } } } : {}),
    ...(card.depth ? { projectionDepth: -card.depth } : {}),  // negative: in view heights
    ...(card.boxes === false ? { showDefaultAnnotations: false } : {}),
    crossSectionBackgroundColor: "#000000", showAxisLines: false, layers,
    layout: card.panels.length === 1
      ? { type: "viewer", layers: card.panels[0], layout: card.layouts?.[0] ?? "xy" }
      : { type: "row", children: card.panels.map((names, i) => ({ type: "viewer", layers: names, layout: card.layouts?.[i] ?? "xy" })) },
    selectedLayer: { visible: false }, size: [main.clientWidth, main.clientHeight],
  };
}

/** The date at the viewer's position on a timeline axis, and what happened that day, kept
 * up to date as the viewer moves or plays (the viewer itself shows time only in seconds). */
function showDates(ng: HTMLIFrameElement, t: Timeline, names: string[]) {
  const axis = names.indexOf(t.axis), start = Date.parse(`${t.start}T00:00:00Z`);
  const fmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  let last = "";
  const update = (position: Float32Array) => {
    const day = new Date(start + Math.floor(position[axis]) * 86400e3), iso = day.toISOString().slice(0, 10);
    if (iso === last) return;
    last = iso;
    $("date").textContent = fmt.format(day);
    $("event").textContent = t.events.find((e) => e.from <= iso && iso <= (e.to ?? e.from))?.text ?? "";
  };
  $("when").hidden = false;
  const attach = () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const viewer = (ng.contentWindow as any)?.viewer;
    if (!viewer?.position) return void setTimeout(attach, 200);
    viewer.position.changed.add(() => update(viewer.position.value));
    update(viewer.position.value);
  };
  attach();
}

type NgLayer = { name: string; type: string; source: unknown; [k: string]: unknown };
interface NgState { layers: NgLayer[]; [k: string]: unknown }
interface NgViewer { state: { toJSON(): NgState; restoreState(s: NgState): void; changed?: { add(f: () => void): void } } }

type OpSpec = Record<string, unknown>;
const edited: Record<string, OpSpec[]> = {};  // each view's ops as the sliders set them
const python: Record<string, OpSpec> = {};    // the visitor's python op, after a view's ops
const pending: Record<string, OpSpec> = {};   // Python from a link: shown, and in no view's ops until "Run it"
const served: Record<string, string> = {};    // the name each edited view is served under
let firstLayers: Record<string, NgLayer> = {};  // the layers as the card made them
let busy: Promise<unknown> = Promise.resolve();  // edits, one at a time (the first after the viewer is up)

const opsOf = (card: PipelineCard, view: string): OpSpec[] =>
  [...(edited[view] ?? card.views[view].ops ?? []), ...(python[view] ? [python[view]] : [])];

/** View `view` served again with its edits under a new name (returned), and the viewer's
 * layers of it switched to that, keeping the camera. One edit at a time. */
function reserve(card: PipelineCard, ng: HTMLIFrameElement, view: string): Promise<string> {
  const run = busy.then(async () => {
    status("Computing again for what is on screen…");
    const name = await engine.edit(view, { ops: structuredClone(opsOf(card, view)) });
    served[view] = name;
    swapLayers(card, await viewerIn(ng), view, name);
    status("Chunks are computed as the viewer asks for them.");
    return name;
  });
  busy = run.catch(() => {});
  return run;
}

/** Neuroglancer in `ng`, once its page has made it: an edit can come while the iframe is
 * still loading (the code panel is live from the start). */
function viewerIn(ng: HTMLIFrameElement): Promise<NgViewer | undefined> {
  const t0 = performance.now();
  return new Promise((resolve) => {
    const look = () => {
      const viewer = (ng.contentWindow as (Window & { viewer?: NgViewer }) | null)?.viewer;
      if (viewer?.state || performance.now() - t0 > 60_000) resolve(viewer);
      else setTimeout(look, 200);
    };
    look();
  });
}

/** The viewer's layers of `view` reading it as served under `name`: each as the card made it
 * (its shader, colours), unless what the ops make now needs another kind of layer (labels: a
 * segmentation; floats: an image) or another value range (another dtype), when it is a
 * plain layer of that kind, for Neuroglancer to set up. */
function swapLayers(card: PipelineCard, viewer: NgViewer | undefined, view: string, name: string) {
  if (!viewer) return;
  const old = new RegExp(`/virtual/${engine.page}/(precomputed/)?${view}(~\\d+)?/([^|]*)`), to = `/virtual/${engine.page}/${name}/`;
  const url = (src: unknown) => typeof src === "string" ? src : (src as { url?: string } | null)?.url ?? "";
  // the view's volume itself (nothing after its path, whatever form the viewer wrote the URL
  // back in): as the edited view is served (with ops, OME-Zarr); its mesh: renamed
  const next = (u: string) => old.exec(u)?.[3] === "" ? layerUrl(name) : u.replace(old, (_m, _p, _e, rest: string) => `${to}${rest}`);
  const moved = (src: unknown) => typeof src === "string" ? next(src) : { ...(src as object), url: next(url(src)) };
  const now = engine.infos[name], was = engine.infos[view];
  const state = viewer.state.toJSON();
  state.layers = state.layers.map((l) => {
    if (!old.test(url(l.source))) return l;
    const made = card.layers.find((c) => c.name === l.name);
    if (!made || made.type === "mesh") return { ...l, source: moved(l.source) };
    // a segmentation the card made of its code's labels, without them (another dtype): an image
    const type = now.kind === "label" ? "segmentation"
      : now.out.startsWith("float") || (made.type === "segmentation" && now.out !== was.out) ? "image" : made.type;
    if (now.out === was.out) {
      if (l.type === type) return { ...l, source: moved(l.source) };  // the same kind of layer: as the visitor has it (hidden, its shader's controls)
      if (type === made.type) return { ...firstLayers[l.name], source: moved(firstLayers[l.name].source) };  // back to the card's
    }
    return { type, name: l.name, source: moved(l.source), ...(l.visible === false ? { visible: false } : {}) };
  });
  viewer.state.restoreState(state);
}

/** What shows each op parameter on the page (a card's slider, a field of "All parameters"), by
 * view, op and name: each told a value set elsewhere, so the two agree. */
const showing = new Map<string, ((value: unknown) => void)[]>();
const paramKey = (view: string, op: number, param: string) => `${view}/${op}/${param}`;
function shows(view: string, op: number, param: string, show: (value: unknown) => void): () => void {
  const k = paramKey(view, op, param);
  showing.set(k, [...(showing.get(k) ?? []), show]);
  return () => showing.set(k, (showing.get(k) ?? []).filter((s) => s !== show));
}

/** Parameter `param` of op `op` of `view` set to `value`: the view is computed again under a
 * new name, and the viewer's layers of it switched to that, keeping the camera. */
function setParam(card: PipelineCard, ng: HTMLIFrameElement, view: string, op: number, param: string, value: unknown) {
  const list = (edited[view] ??= structuredClone(card.views[view].ops ?? []));
  list[op] = { ...list[op], [param]: value };
  for (const show of showing.get(paramKey(view, op, param)) ?? []) show(value);
  remember(card, ng);
  reserve(card, ng, view).catch((e) => status(`Failed: ${(e as Error).message ?? e}`));
}

/** The page's state into its address, a moment after the last change (a slider dragged, the
 * viewer moved), with no history entry for each; and into this tab's own storage, so a
 * reload of it is told from a link (see state.ts). Python from a link stays pending. */
let rememberTimer = 0, viewerUp = false;  // nothing written before the viewer is up: the address keeps what it opened with
const stateKey = (card: PipelineCard) => `chunkcast:${card.id}`;
function remember(card: PipelineCard, ng: HTMLIFrameElement, now = false) {
  clearTimeout(rememberTimer);
  if (!viewerUp) return;
  const write = () => {
    const viewer = (ng.contentWindow as (Window & { viewer?: NgViewer }) | null)?.viewer;
    const own = Object.fromEntries(Object.entries(python)
      .filter(([v, o]) => !(card.code?.view === v && o.code === card.code.code && !o.params)));  // the card's own code as it is: not kept
    const hash = writeState({ params: changedParams(card, edited), controls: added.map((a) => a.control), python: own, pending, code: coding ?? undefined,
      viewer: viewer?.state ? viewerKept(viewer.state.toJSON()) : undefined });
    history.replaceState(history.state, "", `${location.pathname}${location.search}${hash}`);
    sessionStorage.setItem(stateKey(card), hash);
  };
  if (now) write();
  else rememberTimer = window.setTimeout(write, 400);
}

/** A parameter's value now: as edited, else as the card gives it, else the op's default. */
const paramValue = (card: PipelineCard, view: string, op: number, f: Field) =>
  (edited[view] ?? card.views[view].ops ?? [])[op]?.[f.name] ?? f.default;

/** The card's sliders, each over one op parameter. */
function controls(card: PipelineCard, ng: HTMLIFrameElement) {
  for (const c of card.controls ?? []) {
    const row = document.createElement("label");
    row.className = "control";
    row.innerHTML = `<span></span><output></output><input type="range">`;
    row.querySelector("span")!.textContent = c.label;
    const input = row.querySelector("input")!, out = row.querySelector("output")!;
    const value = Number((edited[c.view] ?? card.views[c.view].ops ?? [])[c.op]?.[c.param] ?? c.min);
    Object.assign(input, { min: String(c.min), max: String(c.max), step: String(c.step), value: String(value) });
    const show = () => { out.textContent = `${input.value}${c.unit}`; };
    show();
    input.addEventListener("input", show);
    input.addEventListener("change", () => setParam(card, ng, c.view, c.op, c.param, Number(input.value)));
    shows(c.view, c.op, c.param, (v) => { if (typeof v === "number") { input.value = String(v); show(); } });
    $("params").before(row);
  }
}

/** The controls the chat added (in the page's state too), each with how to take it away. */
const added: { control: ChatControl; remove: () => void }[] = [];
/** Why the chat's last controls were refused, for its next message. */
let refusedControls: string[] = [];

/** A control the chat added, under the card's: a slider or a checkbox over one op parameter,
 * as a card's slider is, and a button that takes it away. One per parameter: a new one over
 * the same parameter takes the old one's place. */
function addControl(card: PipelineCard, ng: HTMLIFrameElement, c: ChatControl) {
  added.find((a) => paramKey(a.control.view, a.control.op, a.control.param) === paramKey(c.view, c.op, c.param))?.remove();
  const row = document.createElement("label");
  row.className = "control chat";
  row.innerHTML = `<span></span><output></output><button type="button" title="Remove this control">✕</button><input>`;
  row.querySelector("span")!.textContent = c.label;
  const input = row.querySelector("input")!, out = row.querySelector("output")!;
  const op = (edited[c.view] ?? card.views[c.view].ops ?? [])[c.op];  // its value now: as set, else the op's default
  const now = op?.[c.param] ?? opFields(schema as unknown as Schema, String(op?.op))?.find((f) => f.name === c.param)?.default;
  const show = (v: unknown) => {
    if (c.kind === "checkbox") { input.checked = Boolean(v); return; }
    if (typeof v === "number") input.value = String(v);
    out.textContent = `${input.value}${c.unit}`;
  };
  if (c.kind === "checkbox") { input.type = "checkbox"; out.replaceWith(input); }  // in the value's place
  else Object.assign(input, { type: "range", min: String(c.min), max: String(c.max), step: String(c.step) });
  show(now ?? (c.kind === "slider" ? c.min : false));
  if (c.kind === "slider") input.addEventListener("input", () => show(Number(input.value)));
  input.addEventListener("change", () => setParam(card, ng, c.view, c.op, c.param, c.kind === "checkbox" ? input.checked : Number(input.value)));
  const unsubscribe = shows(c.view, c.op, c.param, show);
  const entry = { control: c, remove: () => {
    unsubscribe();
    row.remove();
    added.splice(added.indexOf(entry), 1);
    remember(card, ng);
  } };
  row.querySelector("button")!.addEventListener("click", (e) => { e.preventDefault(); entry.remove(); });
  added.push(entry);
  $("params").before(row);
  $("controls").hidden = false;
  remember(card, ng);
}

/** Controls the chat listed (`items`), each checked against the card and the schema first:
 * those that pass are shown, the rest refused, with why, on the status line and in the
 * chat's next message. `errors`: blocks that could not be read. */
function takeControls(card: PipelineCard, ng: HTMLIFrameElement, items: unknown[], errors: string[] = []) {
  const refused = [...errors];
  let n = 0;
  for (const item of items) {
    const got = checkControl(card, schema as unknown as Schema, item);
    if ("error" in got) refused.push(got.error);
    else { addControl(card, ng, got.control); n++; }
  }
  refusedControls = refused;
  status(`${n ? `Added ${n} control${n > 1 ? "s" : ""} from the chat.` : "No control added."}${refused.length ? ` Refused: ${refused.join("; ")}.` : ""}`);
}

/** "All parameters": a field for each parameter of each op of the card's views (not the
 * python op: the code panel's), made from chunkmirage's schema; what is typed is checked
 * against it, and a value the op takes computes the view again. The number of fields. */
function parameters(card: PipelineCard, ng: HTMLIFrameElement): number {
  let n = 0;
  for (const [view, v] of Object.entries(card.views)) {
    const names = card.layers.filter((l) => l.view === view).map((l) => l.name).join(", ") || view;
    (v.ops ?? []).forEach((op, i) => {
      const fields = op.op === "python" ? null : opFields(schema as unknown as Schema, String(op.op));
      if (!fields?.length) return;
      const group = document.createElement("fieldset");
      group.append(Object.assign(document.createElement("legend"), { textContent: `${names} · ${op.op}` }));
      for (const f of fields) group.append(param(card, ng, view, i, f));
      $("params-list").append(group);
      n += fields.length;
    });
  }
  ($("params").querySelector("summary")!).textContent = `All parameters (${n})`;
  $("params").hidden = !n;
  return n;
}

/** One parameter's row: its name (the schema's description on hover) and its field. */
function param(card: PipelineCard, ng: HTMLIFrameElement, view: string, op: number, f: Field): HTMLElement {
  const row = document.createElement("label");
  row.className = "param";
  const name = Object.assign(document.createElement("span"), { textContent: f.name, title: f.description });
  const value = paramValue(card, view, op, f);
  let input: HTMLInputElement | HTMLSelectElement;
  if (f.kind === "select") {
    input = document.createElement("select");
    for (const o of f.options) input.append(new Option(o, o));
  } else {
    input = document.createElement("input");
    if (f.kind === "checkbox") input.type = "checkbox";
    else if (f.kind === "slider") Object.assign(input, { type: "range", min: String(f.min), max: String(f.max), step: String(f.step) });
    else Object.assign(input, { type: "text", spellcheck: false, placeholder: f.nullable ? "none" : "",
      inputMode: f.kind === "number" ? "decimal" : "text" });
  }
  const out = document.createElement("output");
  const put = (v: unknown) => {
    if (input instanceof HTMLInputElement && input.type === "checkbox") input.checked = Boolean(v);
    else input.value = shown(v);
    out.textContent = shown(v);
    input.classList.remove("bad");
    input.title = "";
  };
  put(value);
  if (f.kind === "slider") input.addEventListener("input", () => { out.textContent = input.value; });
  input.addEventListener("change", () => {
    const got = check(f, input instanceof HTMLInputElement && input.type === "checkbox" ? input.checked : input.value);
    if ("error" in got) {
      input.classList.add("bad");
      input.title = got.error;
      status(`Not changed: ${got.error}.`);
      return;
    }
    setParam(card, ng, view, op, f.name, got.value);
  });
  shows(view, op, f.name, put);
  if (f.kind === "slider") row.append(name, out, input);
  else row.append(name, input);
  return row;
}

// ---- the visitor's Python: a python op after a view's ops, edited in the page -----------------

const TEMPLATE = (schema.$defs as unknown as Record<string, { properties: { code: { default: string } } }>).PythonOp.properties.code.default;
let coding: string | null = null;  // the view whose Python is open

/** A Python error as the editor shows it: the code's line and what went wrong, not the
 * worker's whole traceback. */
function showError(message: string) {
  const lines = message.trim().split("\n");
  const invalid = lines.find((l) => /^\s*Value error, /.test(l));
  const at = lines.filter((l) => l.includes('"<python op>"')).pop()?.trim().replace(/^File "<python op>", /, "");
  $("code-error").textContent = invalid
    ? invalid.trim().replace(/^Value error, /, "").replace(/ \[type=.*$/, "")
    : [at, lines[lines.length - 1]].filter(Boolean).join(": ");
  $("code-error").hidden = false;
}

/** What "copy as plugin" gives: a module whose op is this code, its sliders its parameters
 * (as the control page's button gives). */
function pluginSource(code: string, name = "my_op"): string {
  const cls = name.split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join("");
  const body = code.replace(/\\/g, "\\\\").replace(/'''/g, "\\'\\'\\'");
  return `# ${name}.py: an op made from code written for chunkmirage's python op. Register it in\n`
    + `# pyproject.toml:  [project.entry-points."chunkmirage.ops"]  ${name} = "${name}:${cls}"\n`
    + `from chunkmirage.ops import python_op\n\n${cls} = python_op("${name}", '''\\\n${body.endsWith("\n") ? body : `${body}\n`}''')\n`;
}

/** `code` with each `#uicontrol` line's default the value its slider has now (`params`), so
 * the code saved runs from the command line as it does here. */
function withParams(code: string, params: Record<string, unknown> = {}): string {
  return code.split("\n").map((line) => {
    const m = /^(\s*#uicontrol\s+\w+\s+(\w+)\s+\w+\()(.*)(\)\s*)$/.exec(line);
    if (!m || !(m[2] in params)) return line;
    const args = m[3].split(",").map((a) => a.trim()).filter((a) => a && !a.startsWith("default="));
    return `${m[1]}${[...args, `default=${String(params[m[2]])}`].join(", ")}${m[4]}`;
  }).join("\n");
}

/** The code panel: pick a view, add Python to it and edit it; the view is served again a
 * moment after each change, and the code's #uicontrol lines become sliders under it. Python
 * from a link is shown, and runs when the visitor says so. */
function code(card: PipelineCard, ng: HTMLIFrameElement, saved: PageState, trusted: boolean): () => void {
  const views = pythonViews(card);
  if (!views.length) return () => {};
  const pick = $<HTMLSelectElement>("code-view"), text = $<HTMLTextAreaElement>("code-text");
  const editor = codeEditor(text);  // highlighted, over the textarea the panel reads
  Object.assign(window, { editor: editor.view });  // for a console, and the headless checks
  const names = (v: string) => card.layers.filter((l) => l.view === v).map((l) => l.name).join(", ");
  for (const v of views) pick.append(new Option(`${names(v)}: ${pythonInput(card, v)}`, v));
  pick.hidden = views.length === 1;
  const at = (view: string) => String(opsOf(card, view).length - 1);  // the python op's index
  let timer = 0;
  const sliders = (view: string, controls: Control[]) => {
    const box = $("code-sliders");
    box.replaceChildren();
    for (const c of controls) {
      const row = document.createElement("label");
      row.className = "control";
      row.innerHTML = "<span></span><output></output><input>";
      row.querySelector("span")!.textContent = c.name;
      const input = row.querySelector("input")!, out = row.querySelector("output")!;
      const value = (python[view].params as Record<string, number | boolean> | undefined)?.[c.name] ?? c.default;
      if (c.type === "bool") Object.assign(input, { type: "checkbox", checked: Boolean(value) });
      else Object.assign(input, { type: "range", min: String(c.min), max: String(c.max), step: c.step === null ? "any" : String(c.step), value: String(value) });
      const show = () => { out.textContent = c.type === "bool" ? "" : input.value; };
      show();
      input.addEventListener("input", show);
      input.addEventListener("change", () => {
        const v = c.type === "bool" ? input.checked : Number(input.value);
        python[view] = { ...python[view], params: { ...(python[view].params as object | undefined), [c.name]: v } };
        remember(card, ng);
        void run(view);
      });
      box.append(row);
    }
  };
  const run = async (view: string) => {
    engine.failure = null;
    if (coding === view) $("code-error").hidden = true;
    try {
      const name = await reserve(card, ng, view);
      // an error of the view as served before, shown meanwhile, is not this code's
      if (coding === view && failedView() !== name) $("code-error").hidden = true;
      if (coding === view && python[view]) sliders(view, engine.infos[name].controls?.[at(view)] ?? []);
    } catch (e) {
      if (coding === view) showError(String((e as Error).message ?? e));
      status("The view's Python failed: see under it.");
    }
  };
  // Python the address holds: what this tab ran before a reload runs again; Python from a
  // link is shown but in no view's ops (so not run, by an edit of any kind) until the
  // visitor presses "Run it"
  const ran = pythonOps(card, saved.python);
  Object.assign(pending, pythonOps(card, saved.pending), trusted ? {} : ran);
  if (trusted) Object.assign(python, ran);
  const open = (view: string) => {
    coding = view;
    remember(card, ng);
    pick.value = view;
    $("code-where").textContent = `Gets this layer's data ${pythonInput(card, view)}; the layer shows what it returns.`;
    const shown = pending[view] ?? python[view];
    $("code-edit").hidden = !shown;
    $("code-add").hidden = Boolean(shown);
    $("code-trust").hidden = !Object.keys(pending).length;
    document.body.classList.toggle("coding", Boolean(shown));
    $("code-error").hidden = true;
    $("code-sliders").replaceChildren();
    if (!shown) return;
    editor.set(String(shown.code));
    if (!pending[view] && served[view]) sliders(view, engine.infos[served[view]]?.controls?.[at(view)] ?? []);
  };
  pick.addEventListener("change", () => open(pick.value));
  $("code-add").addEventListener("click", () => {
    const view = coding!;
    python[view] = { op: "python", code: TEMPLATE };
    open(view);
    remember(card, ng);
    void run(view);
  });
  $("code-remove").addEventListener("click", () => {
    const view = coding!;
    delete pending[view];
    delete python[view];
    open(view);
    remember(card, ng);
    void run(view);
  });
  text.addEventListener("input", () => {
    const view = coding!;
    if (pending[view]) { pending[view] = { ...pending[view], code: text.value }; remember(card, ng); return; }
    python[view] = { ...python[view], code: text.value };
    remember(card, ng);
    clearTimeout(timer);
    timer = window.setTimeout(() => void run(view), 700);
  });
  $("code-run").addEventListener("click", () => {
    const views = Object.keys(pending);
    for (const v of views) { python[v] = pending[v]; delete pending[v]; }
    open(coding!);
    remember(card, ng);
    for (const v of views) void run(v);
  });
  $("code-share").addEventListener("click", () => {
    remember(card, ng, true);  // the address is the link: as the page is now
    void navigator.clipboard.writeText(location.href);
    status("Copied a link to this demo as it is now: its settings, view and Python. The Python shows, and runs when the visitor chooses.");
  });
  $("code-plugin").addEventListener("click", () => {
    void navigator.clipboard.writeText(pluginSource(text.value));
    status("Copied a module defining the op, for the chunkmirage.ops entry point.");
  });
  // the chat: what the model is told of the layer with each message, and the code it writes,
  // into the editor and run (a link's code it was not shown is dropped, as by "Remove")
  let asked: string | null = null;  // the view a question was about: the code that answers it is its
  const context = () => {
    const view = coding!, src = engine.sources[view];
    if (!src) throw new Error("the data is still opening: ask once the status says Python is ready");
    asked = view;
    const l0 = src.levels[0], chunk = card.views[view].chunk;
    const ops = card.views[view].ops ?? [], op = pending[view] ?? python[view];
    const input = !ops.length ? src.dtype : card.code?.view === view ? "" : engine.infos[view]?.out ?? "";
    const whole = l0.shape.every((n, i) => (chunk.at(i - l0.shape.length) ?? 0) >= n);
    const shown = (id: string) => $(id).hidden ? "" : $(id).textContent ?? "";
    const refused = refusedControls;
    refusedControls = [];  // told once
    return [
      `Layer ${names(view)}: apply gets its data ${pythonInput(card, view)}${input ? `, ${input}` : ""}${src.channels > 1 ? `, ${src.channels} channels` : ""}.`,
      `Axes ${src.axes.map((a) => a.name).join(", ")}; full resolution ${l0.shape.join(" x ")} voxels of ${l0.voxel.map((v) => +v.toPrecision(4)).join(" x ")} ${src.axes.at(-1)!.unit};`
        + ` ${src.levels.length} levels: ${src.levels.map((l) => l.shape.join(" x ")).join(", ")}.`,
      `Chunks: ${chunk.join(" x ")} voxels${whole ? " (at full resolution the layer is one chunk)" : ""}.`,
      gpuHere === null ? ""
        : gpuHere ? "GPU: this browser has WebGPU, so gpu.to_device puts the block on the GPU."
        : "GPU: none in this browser (no WebGPU, or no JSPI): gpu.to_device gives numpy, and the same code runs on the CPU.",
      op ? `The code now${pending[view] ? " (from a link, shown but not run yet)" : ""}:\n\`\`\`python\n${String(op.code).trimEnd()}\n\`\`\`` : "No code yet: the layer shows its data as is.",
      op?.params ? `Its sliders: ${Object.entries(op.params as object).map(([k, v]) => `${k}=${v}`).join(", ")}.` : "",
      shown("code-error") ? `It fails: ${shown("code-error")}` : "",
      shown("code-output") ? `It printed:\n${shown("code-output")}` : "",
      shown("code-timing") ? `Its chunks so far, per level (medians):\n${shown("code-timing")}` : "",
      `The pipeline's parameters, for controls:\n${paramsContext(card, schema as unknown as Schema, (v) => edited[v] ?? card.views[v].ops ?? [])}`,
      added.length ? `Controls added so far: ${added.map((a) => `${a.control.label} (view ${a.control.view}, op ${a.control.op}, ${a.control.param})`).join("; ")}.` : "",
      refused.length ? `The page refused your last controls: ${refused.join("; ")}.` : "",
    ].filter(Boolean).join("\n");
  };
  const put = (code: string) => {
    const view = asked ?? coding!;  // the layer asked about, if the picker moved meanwhile
    delete pending[view];
    python[view] = { ...python[view], op: "python", code };
    open(view);
    remember(card, ng);
    void run(view);
  };
  const ask = $<HTMLDetailsElement>("ask");
  ask.addEventListener("toggle", () => {
    void import("./chat").then((m) => m.chatPanel(ask, { context, put, controls: (items, errors) => takeControls(card, ng, items, errors) }))
      .catch((e) => status(`The chat failed to load: ${(e as Error).message ?? e}`));
  }, { once: true });
  // a link's Python, else the code open before, else the card's, else a layer as read (the
  // data itself), else the first
  const before = saved.code && views.includes(saved.code) ? saved.code : undefined;
  open(Object.keys(pending)[0] ?? before ?? card.code?.view ?? views.find((v) => !card.views[v].ops?.length) ?? views[0]);
  for (const v of Object.keys(ran)) if (trusted) void run(v);  // after the viewer is up, as edits are
  $("code").hidden = false;
  // a card's own Python runs from the start: its sliders, once Python has read them
  return () => { if (coding && served[coding] && !pending[coding]) open(coding); };
}

async function start() {
  const id = new URLSearchParams(location.search).get("card") ?? "contacts";
  const card = CARDS.find((c): c is PipelineCard => c.kind === "pipeline" && c.id === id);
  if (!card) { status(`No pipeline demo called "${id}".`); return; }
  document.title = card.title;
  $("title").textContent = card.title;
  $("blurb").textContent = card.blurb;
  $("data").textContent = card.data;
  $("command").textContent = card.command;
  const t0 = performance.now();
  if (card.code) {  // the card's own Python, in its view from the start
    python[card.code.view] = { op: "python", code: card.code.code };
    served[card.code.view] = card.code.view;
  }
  const views = Object.fromEntries(Object.keys(card.views).map((v) => [v, { ...card.views[v], ops: opsOf(card, v) }]));
  const ng = $<HTMLIFrameElement>("ng");
  // the code panel at once (the code is the page's), its edits waiting for the data and viewer
  let up = () => {};
  busy = new Promise<void>((r) => { up = r; });
  // the state the address holds (state.ts): a reload of this tab, or a link
  const saved = readState(location.hash);
  const trusted = Boolean(location.hash) && sessionStorage.getItem(stateKey(card)) === location.hash;
  const planned = code(card, ng, saved, trusted);
  await engine.start(views, status);  // the data opened; Python still loading
  const made = await viewerState(card);
  firstLayers = Object.fromEntries(made.layers.map((l) => [l.name, l as NgLayer]));
  const state = viewerRestored(made as typeof made & { layers: NgLayer[] }, saved.viewer);
  // its parameters: computed again once the viewer is up, as a slider's change is
  const { edited: restored, refused } = restoreParams(card, schema as unknown as Schema, saved.params);
  Object.assign(edited, restored);
  if (card.code) {  // the code the command reads, as it is now
    const view = card.code.view, file = `${view}.py`, save = $<HTMLButtonElement>("save-code");
    Object.assign(save, { hidden: false, textContent: `Save ${file}` });
    $("save-note").hidden = false;
    save.addEventListener("click", () => {
      const op = python[view] ?? { code: card.code!.code };
      const a = Object.assign(document.createElement("a"), { download: file,
        href: URL.createObjectURL(new Blob([withParams(String(op.code), op.params as Record<string, unknown>)], { type: "text/x-python" })) });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 0);  // after the download has started
    });
  }
  ng.src = `ng/index.html#!${encodeURIComponent(JSON.stringify(state))}`;
  ng.hidden = false;
  void logToServer(ng);
  if (card.timeline) showDates(ng, card.timeline, state.displayDimensions);
  up();
  for (const view of Object.keys(restored)) reserve(card, ng, view).catch((e) => status(`Failed: ${(e as Error).message ?? e}`));
  void viewerIn(ng).then((viewer) => {
    viewer?.state.changed?.add(() => remember(card, ng));
    viewerUp = Boolean(viewer);
    remember(card, ng);
  });
  controls(card, ng);
  const fields = parameters(card, ng);
  $("controls").hidden = !card.controls?.length && !fields;
  // the chat's controls the address holds: data, checked as the chat's are, so a link's too
  for (const item of Array.isArray(saved.controls) ? saved.controls : []) {
    const got = checkControl(card, schema as unknown as Schema, item);
    if ("error" in got) refused.push(got.error);
    else addControl(card, ng, got.control);
  }
  consumers(card);
  $("empty").hidden = true;
  showCounts();
  // for a console, and the headless checks (the chat's controls without a model)
  Object.assign(window, { engine, addControls: (items: unknown[]) => takeControls(card, ng, items) });
  await engine.ready;  // the viewer's requests wait for it
  planned();
  status(`Python ready in ${((performance.now() - t0) / 1000).toFixed(1)} s. Chunks are computed as the viewer asks for them.`
    + (refused.length ? ` Settings in the link not applied: ${refused.join("; ")}.` : ""));
}

/** The "Read by" picker: the same views read by Neuroglancer, a web map or GDAL, each made
 * the first time it is picked. */
function consumers(card: PipelineCard) {
  const c = card.consumers;
  if (!c) return;
  const pick = $<HTMLSelectElement>("consumer"), note = $("consumer-note");
  const notes: Record<string, string> = {
    neuroglancer: "Neuroglancer reads the views as OME-Zarr.",
    map: "OpenLayers, a GIS web map, reads the views as GeoZarr: the same chunks, laid out as map tiles.",
    gdal: "GDAL, the library under most GIS software, compiled to WebAssembly: it opens a view as a zarr and writes a GeoTIFF.",
  };
  for (const [v, t] of [["neuroglancer", "Neuroglancer"], ["map", "OpenLayers (web map)"], ["gdal", "GDAL (WebAssembly)"]]) pick.append(new Option(t, v));
  const made = new Set<string>();
  const show = async () => {
    const which = pick.value;
    note.textContent = `${notes[which]} Desktop readers: ${c.python}`;
    $("ng").hidden = which !== "neuroglancer";
    $("map").hidden = which !== "map";
    $("gdal").hidden = which !== "gdal";
    if (made.has(which) || which === "neuroglancer") return;
    made.add(which);
    const m = await import("./consumers");
    if (which === "map") await m.showMap($("map"), engine, c, card.position.slice(1), card.zoom);
    else m.gdalPanel($("gdal"), engine, c);
  };
  pick.addEventListener("change", () => void show().catch((e) => status(`Failed: ${(e as Error).message ?? e}`)));
  $("consumers").hidden = false;
  void show();
}

$("copy").addEventListener("click", () => void navigator.clipboard.writeText($("command").textContent ?? ""));
start().catch((e) => { console.error(e); status(`Failed: ${(e as Error).message ?? e}`); });

// ------------------------------------------------ served from this machine: a log
/** On a page served by serve.py (which answers its first post to /log), what the engine
 * is doing (every 2 s while it changes: chunks computed, running, waiting, given up, failed,
 * and the service worker's store reads), each chunk that failed, and the page's, viewer's and
 * service worker's errors, posted to /log, which prints them: a demo followed from the
 * terminal that serves it. Elsewhere (the site, vite preview) the first post fails and
 * nothing more is sent. */
async function logToServer(ng: HTMLIFrameElement) {
  const hello = JSON.stringify({ page: location.pathname + location.search });
  if (!(await fetch("log", { method: "POST", body: hello }).then((r) => r.status === 204, () => false))) return;
  const send = (o: Record<string, unknown>) => navigator.sendBeacon("log", JSON.stringify({ t: Math.round(performance.now() / 100) / 10, ...o }));
  const workerLogs = () => navigator.serviceWorker.controller?.postMessage({ type: "log" });  // again each tick: a worker restarts idle
  workerLogs();
  const store = () => new Promise<StoreStats | null>((done) => {
    const worker = navigator.serviceWorker.controller;
    if (!worker) return done(null);
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => done(e.data as StoreStats);
    worker.postMessage({ type: "store-stats" }, [ch.port2]);
    setTimeout(() => done(null), 1000);
  });
  let last = "", failed = 0;
  setInterval(async () => {
    workerLogs();
    const c = engine.counts, line = { computed: c.computed, running: engine.running, waiting: engine.waiting, dropped: c.dropped, failed: c.failed, store: await store() };
    const now = JSON.stringify(line);
    if (now !== last) { last = now; send(line); }
    if (c.failed > failed && engine.failure) { failed = c.failed; send({ failure: engine.failure }); }
  }, 2000);
  addEventListener("error", (e) => send({ error: String(e.message) }));
  addEventListener("unhandledrejection", (e) => send({ rejection: String((e.reason as Error)?.message ?? e.reason) }));
  // the viewer's own complaints (a chunk it could not fetch or decode), once its frame is up
  ng.addEventListener("load", () => {
    const w = ng.contentWindow as (Window & typeof globalThis) | null;
    if (!w) return;
    for (const level of ["error", "warn"] as const) {
      const was = w.console[level].bind(w.console);
      w.console[level] = (...args: unknown[]) => { send({ viewer: level, message: args.map(String).join(" ").slice(0, 500) }); was(...args); };
    }
    w.addEventListener("error", (e) => send({ viewer: "error", message: String(e.message) }));
  });
}
