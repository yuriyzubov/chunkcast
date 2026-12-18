// An op's parameters as fields of a form, from chunkmirage's JSON Schema (the one the engine's
// pydantic models are generated from): what each takes, its bounds and default, and its
// description. The panel's "All parameters" list draws them; `check` reads what a visitor
// typed into the value the op gets, or says why it cannot be one. No DOM here: Node tests it.

/** A JSON Schema of one property, as chunkmirage's schema writes them. */
interface Prop {
  type?: string; anyOf?: Prop[]; items?: Prop; minItems?: number; maxItems?: number;
  minimum?: number; maximum?: number; exclusiveMinimum?: number; exclusiveMaximum?: number;
  pattern?: string; enum?: unknown[]; const?: unknown; default?: unknown; description?: string;
}
interface Def { properties?: Record<string, Prop>; description?: string }
export interface Schema { $defs: Record<string, Def> }

/** Where a number must lie: each bound inclusive unless `open`. */
export interface Bounds { min?: number; max?: number; minOpen?: boolean; maxOpen?: boolean }

interface Common { name: string; description: string; default: unknown; nullable: boolean }
/** One parameter's field: a slider where both ends are known, else a number box; a checkbox;
 * a choice among fixed words; free text; or a list of integers, as "0, 1". `nullable`: left
 * empty, the parameter is null (the op's "none"). */
export type Field = Common & (
  | { kind: "slider"; integer: boolean; bounds: Bounds; min: number; max: number; step: number }
  | { kind: "number"; integer: boolean; bounds: Bounds }
  | { kind: "checkbox" }
  | { kind: "select"; options: string[] }
  | { kind: "text" }
  | { kind: "list"; length?: number }
);

/** A slider's step: about a hundredth of its range, rounded down to 1, 2 or 5 times a power of ten. */
export function niceStep(range: number): number {
  const raw = range / 100, ten = 10 ** Math.floor(Math.log10(raw));
  return [5, 2, 1].map((m) => m * ten).find((s) => s <= raw) ?? ten;
}

/** The fields of op `op` (its name, e.g. "threshold"), or null if the schema has no such op. */
export function opFields(schema: Schema, op: string): Field[] | null {
  const def = Object.values(schema.$defs).find((d) => d.properties?.op?.const === op);
  if (!def) return null;
  return Object.entries(def.properties!).filter(([name]) => name !== "op").map(([name, p]) => field(name, p));
}

function field(name: string, p: Prop): Field {
  const options = p.anyOf ?? [p];
  const nullable = options.some((o) => o.type === "null");
  const t = options.find((o) => o.type !== "null") ?? {};
  const common = { name, description: p.description ?? "", default: p.default, nullable };
  if (t.type === "boolean") return { ...common, kind: "checkbox" };
  if (t.type === "array") return { ...common, kind: "list", ...(t.minItems !== undefined && t.minItems === t.maxItems ? { length: t.minItems } : {}) };
  if (t.type === "string") {
    const words = /^\^\(([\w|]+)\)\$$/.exec(t.pattern ?? "")?.[1].split("|") ?? (t.enum as string[] | undefined);
    return words ? { ...common, kind: "select", options: words } : { ...common, kind: "text" };
  }
  const integer = t.type === "integer";
  const bounds: Bounds = {
    ...(t.minimum !== undefined ? { min: t.minimum } : t.exclusiveMinimum !== undefined ? { min: t.exclusiveMinimum, minOpen: true } : {}),
    ...(t.maximum !== undefined ? { max: t.maximum } : t.exclusiveMaximum !== undefined ? { max: t.exclusiveMaximum, maxOpen: true } : {}),
  };
  if (bounds.min === undefined || bounds.max === undefined || nullable) return { ...common, kind: "number", integer, bounds };
  const step = integer ? 1 : niceStep(bounds.max - bounds.min);
  // a slider's ends are values the op takes: an open end one step in
  return { ...common, kind: "slider", integer, bounds, step,
    min: bounds.minOpen ? bounds.min + step : bounds.min, max: bounds.maxOpen ? bounds.max - step : bounds.max };
}

const inBounds = (x: number, b: Bounds) =>
  (b.min === undefined || (b.minOpen ? x > b.min : x >= b.min)) && (b.max === undefined || (b.maxOpen ? x < b.max : x <= b.max));
const said = (b: Bounds) => [b.min !== undefined ? `${b.minOpen ? "above" : "at least"} ${b.min}` : "", b.max !== undefined ? `${b.maxOpen ? "below" : "at most"} ${b.max}` : ""]
  .filter(Boolean).join(" and ");

/** The value `field` takes from what was typed (`raw`; a checkbox's state), or why it cannot. */
export function check(field: Field, raw: string | boolean): { value: unknown } | { error: string } {
  if (field.kind === "checkbox") return { value: Boolean(raw) };
  const text = String(raw).trim();
  if (!text) return field.nullable ? { value: null } : { error: `${field.name} needs a value` };
  if (field.kind === "text") return { value: text };
  if (field.kind === "select") return field.options.includes(text) ? { value: text } : { error: `${field.name} is one of ${field.options.join(", ")}` };
  if (field.kind === "list") {
    const items = text.split(/[\s,]+/).filter(Boolean).map(Number);
    if (items.some((x) => !Number.isInteger(x))) return { error: `${field.name} is whole numbers, as "0, 1"` };
    if (field.length !== undefined && items.length !== field.length) return { error: `${field.name} is ${field.length} whole numbers` };
    return { value: items };
  }
  const x = Number(text);
  if (!Number.isFinite(x)) return { error: `${field.name} is a number` };
  if (field.integer && !Number.isInteger(x)) return { error: `${field.name} is a whole number` };
  if (!inBounds(x, field.bounds)) return { error: `${field.name} is ${said(field.bounds)}` };
  return { value: x };
}

/** A value as its field shows it: a list as "0, 1", none as empty. */
export function shown(value: unknown): string {
  return value === null || value === undefined ? "" : Array.isArray(value) ? value.join(", ") : String(value);
}
