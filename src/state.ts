// The pipeline page's state in its address, as Neuroglancer keeps its own there: the op
// parameters changed from the card's, the controls the chat added, the visitor's Python, the
// code open, and the viewer (its camera and layers). A reload opens the page as it was, and the address is the link
// to share. Python is code, so where it came from matters: what this tab wrote (a reload)
// runs again; what came from elsewhere (a link) is shown, and runs when the visitor says so.
// The values and controls are checked against the schema, as typed ones are (controls.ts
// checks the controls). No DOM here: Node tests it.
import type { PipelineCard } from "./cards.ts";
import { check, opFields, shown, type Schema } from "./fields.ts";

export type OpSpec = Record<string, unknown>;

/** What `#state=` holds. */
export interface PageState {
  /** Op parameters changed from the card's: by view, op index and name. */
  params?: Record<string, Record<string, Record<string, unknown>>>;
  /** The controls the chat added, as controls.ts checks them. */
  controls?: unknown[];
  /** Python ops that run, by view. */
  python?: Record<string, OpSpec>;
  /** Python ops shown and not run yet (from a link), by view. */
  pending?: Record<string, OpSpec>;
  /** The view whose code is open. */
  code?: string;
  /** Neuroglancer's state, its layers without their sources (which name this visit's engine). */
  viewer?: Record<string, unknown>;
}

/** The state in `hash`: `#state=`, or a link from before it, `#python=` (Python, shown and
 * not run). Anything else, or what does not parse, is no state. */
export function readState(hash: string): PageState {
  const m = /[#&](state|python)=([^&]*)/.exec(hash);
  if (!m) return {};
  try {
    const got = JSON.parse(decodeURIComponent(m[2])) as unknown;
    if (!got || typeof got !== "object" || Array.isArray(got)) return {};
    return m[1] === "python" ? { pending: got as Record<string, OpSpec> } : got as PageState;
  } catch { return {}; }
}

/** The address's hash for `state`: empty parts left out, so a page as the card made it has
 * none. */
export function writeState(state: PageState): string {
  const kept = Object.fromEntries(Object.entries(state).filter(([, v]) =>
    v !== undefined && !(typeof v === "object" && v !== null && !Object.keys(v).length)));
  return Object.keys(kept).length ? `#state=${encodeURIComponent(JSON.stringify(kept))}` : "";
}

/** The parameters of `edited` (each view's ops now) that differ from the card's. */
export function changedParams(card: PipelineCard, edited: Record<string, OpSpec[]>): NonNullable<PageState["params"]> {
  const out: NonNullable<PageState["params"]> = {};
  for (const [view, ops] of Object.entries(edited)) {
    const was = card.views[view]?.ops ?? [];
    ops.forEach((op, i) => {
      for (const [name, value] of Object.entries(op)) {
        if (name === "op" || JSON.stringify(value) === JSON.stringify(was[i]?.[name])) continue;
        ((out[view] ??= {})[String(i)] ??= {})[name] = value;
      }
    });
  }
  return out;
}

/** Each view's ops with `params` set, where the schema takes them; and why the rest were not
 * (a view, op or parameter the card does not have, a python op's, a value out of bounds). */
export function restoreParams(card: PipelineCard, schema: Schema, params: PageState["params"] = {}):
  { edited: Record<string, OpSpec[]>; refused: string[] } {
  const edited: Record<string, OpSpec[]> = {}, refused: string[] = [];
  for (const [view, byOp] of Object.entries(params)) {
    const ops = card.views[view]?.ops;
    if (!ops) { refused.push(`no view ${view}`); continue; }
    for (const [i, values] of Object.entries(byOp ?? {})) {
      const op = ops[Number(i)];
      const fields = op && op.op !== "python" ? opFields(schema, String(op.op)) : null;
      if (!fields) { refused.push(`${view} has no op ${i} with parameters`); continue; }
      for (const [name, value] of Object.entries(values ?? {})) {
        const f = fields.find((x) => x.name === name);
        const got = f ? check(f, typeof value === "boolean" ? value : shown(value)) : { error: `${op.op} has no ${name}` };
        if ("error" in got) { refused.push(got.error); continue; }
        const list = (edited[view] ??= structuredClone(ops));
        list[Number(i)] = { ...list[Number(i)], [name]: got.value };
      }
    }
  }
  return { edited, refused };
}

/** Python ops by view, of the card's views only, each its code and its sliders' values. */
export function pythonOps(card: PipelineCard, got: unknown): Record<string, OpSpec> {
  if (!got || typeof got !== "object") return {};
  return Object.fromEntries(Object.entries(got as Record<string, OpSpec>)
    .filter(([v, o]) => v in card.views && o?.op === "python" && typeof o.code === "string")
    .map(([v, o]) => [v, { op: "python", code: o.code,
      ...(o.params && typeof o.params === "object" && !Array.isArray(o.params) ? { params: o.params } : {}) }]));
}

type NgLayer = { name: string; type?: string; source?: unknown; [k: string]: unknown };

/** Neuroglancer's state to keep: all of it but the layers' sources, and the size of the
 * frame, which is the window's. */
export function viewerKept(state: Record<string, unknown>): Record<string, unknown> {
  const { size: _size, layers, ...rest } = state;
  return { ...rest, layers: (layers as NgLayer[] | undefined ?? []).map(({ source: _source, ...l }) => l) };
}

/** The viewer's state as the card made it (`made`), with what was kept (`kept`) over it: the
 * camera and the layout as kept; a layer as kept where it is still the same kind (its
 * shader, colours, whether it shows), else only whether it shows. The sources are the
 * card's, for this visit's engine; layers the card does not have are left out. */
export function viewerRestored<T extends { layers: NgLayer[] }>(made: T, kept: Record<string, unknown> = {}): T {
  const { layers: keptLayers, size: _size, ...rest } = kept;
  const byName = new Map((keptLayers as NgLayer[] | undefined ?? []).map((l) => [l.name, l]));
  const layers = made.layers.map((l) => {
    const k = byName.get(l.name);
    if (!k) return l;
    if (k.type === l.type) return { ...k, source: l.source };  // whole: Neuroglancer leaves defaults out (a layer shown has no `visible`)
    return k.visible === false ? { ...l, visible: false } : (({ visible: _v, ...v }) => v)(l);
  });
  return { ...made, ...rest, layers };
}
