// Controls the chat's model adds to the panel: a reply's ```controls block lists them (JSON:
// a view, an op by its index in the view, a parameter, a label and a range), and each is
// checked against the card and chunkmirage's schema before the page shows it, as a value
// typed into "All parameters" is. Nothing the model writes runs: a control is data. A number
// gets a slider, true/false a checkbox. The same check reads the controls an address holds.
// No DOM here: Node tests it.
import type { PipelineCard } from "./cards.ts";
import { check, niceStep, opFields, type Field, type Schema } from "./fields.ts";

/** A control over parameter `param` of op `op` (its index) of `view`. */
export type ChatControl = { view: string; op: number; param: string; label: string } & (
  | { kind: "slider"; min: number; max: number; step: number; unit: string }
  | { kind: "checkbox" }
);

/** The items of a reply's ```controls blocks, and why a block could not be read. */
export function replyControls(text: string): { items: unknown[]; errors: string[] } {
  const items: unknown[] = [], errors: string[] = [];
  for (const m of text.matchAll(/^[ \t]*```[ \t]*controls[ \t]*\n([\s\S]*?)^[ \t]*```[ \t]*$/gm)) {
    try {
      const got = JSON.parse(m[1]) as unknown;
      items.push(...(Array.isArray(got) ? got : [got]));
    } catch (e) {
      errors.push(`a controls block is not JSON (${(e as Error).message})`);
    }
  }
  return { items, errors };
}

const kinds: Record<Field["kind"], string> = { slider: "a number", number: "a number", checkbox: "true or false", select: "a choice", text: "text", list: "a list" };

/** `raw` as a control of `card`'s, or why it cannot be one. */
export function checkControl(card: PipelineCard, schema: Schema, raw: unknown): { control: ChatControl } | { error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "a control is an object: view, op, param, label, min, max" };
  const c = raw as Record<string, unknown>;
  const views = Object.keys(card.views);
  if (typeof c.view !== "string" || !views.includes(c.view)) return { error: `no view ${String(c.view)}: the views are ${views.join(", ")}` };
  const ops = card.views[c.view].ops ?? [];
  if (!Number.isInteger(c.op) || (c.op as number) < 0 || (c.op as number) >= ops.length) {
    return { error: `${c.view} has no op ${String(c.op)}: its ops are ${ops.map((o, i) => `${i} ${String(o.op)}`).join(", ") || "none"}` };
  }
  const op = ops[c.op as number], name = String(op.op);
  if (name === "python") return { error: "the python op's parameters are #uicontrol lines in its code" };
  const fields = opFields(schema, name) ?? [];
  const f = fields.find((x) => x.name === c.param);
  if (!f) return { error: `${name} has no ${String(c.param)}: it has ${fields.map((x) => x.name).join(", ")}` };
  const base = { view: c.view, op: c.op as number, param: f.name, label: typeof c.label === "string" && c.label.trim() ? c.label.trim() : f.name };
  if (f.kind === "checkbox") return { control: { ...base, kind: "checkbox" } };
  if (f.kind !== "slider" && f.kind !== "number") return { error: `${f.name} is ${kinds[f.kind]}: only a number or true/false gets a control` };
  const given = (v: unknown) => v !== undefined && v !== null;
  const min = given(c.min) ? c.min : f.kind === "slider" ? f.min : undefined;
  const max = given(c.max) ? c.max : f.kind === "slider" ? f.max : undefined;
  if (typeof min !== "number" || typeof max !== "number") return { error: `give ${f.name} a min and a max: the schema gives no range` };
  if (!(min < max)) return { error: `${f.name}'s min must be below its max` };
  for (const end of [min, max]) {
    const got = check(f, String(end));
    if ("error" in got) return { error: `${got.error} (the slider's end ${end})` };
  }
  const step = typeof c.step === "number" && c.step > 0 ? (f.integer ? Math.max(1, Math.round(c.step)) : c.step) : f.integer ? 1 : niceStep(max - min);
  return { control: { ...base, kind: "slider", min, max, step, unit: typeof c.unit === "string" ? c.unit : "" } };
}

/** What a message tells the model of the parameters it can add controls over: each op of
 * each view (not a python op), each parameter with its value now and what it takes. */
export function paramsContext(card: PipelineCard, schema: Schema, ops: (view: string) => Record<string, unknown>[]): string {
  const lines: string[] = [];
  for (const view of Object.keys(card.views)) {
    ops(view).forEach((op, i) => {
      if (op.op === "python") return;
      const fields = opFields(schema, String(op.op));
      if (!fields?.length) return;
      const values = fields.map((f) => {
        const v = op[f.name] ?? f.default, range = f.kind === "slider" ? ` ${f.min}..${f.max}` : f.kind === "number"
          ? ` ${f.bounds.min ?? ""}..${f.bounds.max ?? ""}`.replace(/^ \.\.$/, "") : "";
        return `${f.name}=${JSON.stringify(v ?? null)} (${kinds[f.kind]}${range}${f.nullable ? ", or null" : ""})`;
      });
      lines.push(`- view ${view}, op ${i} ${String(op.op)}: ${values.join(", ")}`);
    });
  }
  return lines.join("\n");
}
