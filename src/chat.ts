// The code panel's chat: ask a model for the Python, with the visitor's own key. Deep Chat
// draws the conversation and calls the provider from this tab, through its own connection to
// each (their APIs differ); the page adds what it knows of the layer to each message and takes
// the code from each reply, into the editor, where it runs as code typed there does, and the
// controls a reply lists (controls.ts), which the page checks before it shows them. Keys are
// kept in this module only (not in the page's storage, which a link's Python could read), for
// this visit, and go nowhere but to the provider picked.
import "deep-chat";  // defines <deep-chat>
import type { DeepChat } from "deep-chat";
import type { DirectConnection } from "deep-chat/dist/types/directConnection";
import type { RequestDetails } from "deep-chat/dist/types/interceptors";
import { replyControls } from "./controls";
import { SYSTEM } from "./prompt";

/** The providers offered, by Deep Chat's name for its connection: the key each takes (none
 * for Ollama, on this computer), the model that answers unless the visitor names another
 * (the box's placeholder; for Claude, the others are offered in its dropdown), and a note
 * in place of the one about keys. The models are Deep Chat 2.5.1's defaults, but for
 * Claude's; check them when it is upgraded. */
export const PROVIDERS: Record<string, { name: string; key: string | null; model: string; models?: string[]; note?: string }> = {
  claude: { name: "Claude (Anthropic)", key: "Anthropic API key", model: "claude-opus-5-5", models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] },
  openAI: { name: "OpenAI", key: "OpenAI API key", model: "gpt-5.4" },
  gemini: { name: "Gemini (Google)", key: "Gemini API key", model: "gemini-2.5-flash" },
  openRouter: { name: "OpenRouter (many models)", key: "OpenRouter API key", model: "anthropic/claude-sonnet-5-5" },
  mistral: { name: "Mistral", key: "Mistral API key", model: "mistral-small-latest" },
  deepSeek: { name: "DeepSeek", key: "DeepSeek API key", model: "deepseek-chat" },
  groq: { name: "Groq", key: "Groq API key", model: "llama-3.3-70b-versatile" },
  ollama: { name: "Ollama (this computer, free)", key: null, model: "llama3.2",
    note: "Ollama answers a web page only if started with OLLAMA_ORIGINS set to allow it, e.g. OLLAMA_ORIGINS=\"*\" ollama serve. Name a model you have pulled. The code a reply ends with replaces the code above and runs here." },
};

/** The last fenced block of a reply that defines apply, if one does (whatever the fence
 * says the language is: a reply may have shell or text blocks too). */
export function replyCode(text: string): string | null {
  const blocks = [...text.matchAll(/^[ \t]*```[^\n]*\n([\s\S]*?)^[ \t]*```[ \t]*$/gm)].map((m) => m[1]);
  const code = blocks.reverse().find((b) => /^\s*def apply\s*\(/m.test(b));
  return code ? `${code.trimEnd()}\n` : null;
}

/** `note` before the text of the last message of a request, whichever provider's shape it
 * has: Claude's and OpenAI-style `messages`, OpenAI's `input`, Gemini's `contents`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function prefixLast(body: any, note: string) {
  if (typeof body?.input === "string") { body.input = note + body.input; return; }
  const last = [body?.messages, body?.input, body?.contents].find(Array.isArray)?.at(-1);
  if (typeof last?.content === "string") { last.content = note + last.content; return; }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const part = [last?.content, last?.parts].find(Array.isArray)?.find((p: any) => typeof p?.text === "string");
  if (part) part.text = note + part.text;
}

export interface ChatHooks {
  /** The layer, its data and its code now, for the next message. */
  context(): string;
  /** Code a reply ends with: into the editor, and run. */
  put(code: string): void;
  /** The controls a reply lists, not checked yet, and why a block of them could not be read. */
  controls(items: unknown[], errors: string[]): void;
}

/** The chat in `box`, in place of its `.chat`: the page loads this module (and Deep Chat) the
 * first time the visitor opens it. Deep Chat connects once, when it is first drawn, so a new
 * provider, model or key is a new chat, the conversation carried over. */
export function chatPanel(box: HTMLElement, hooks: ChatHooks) {
  const provider = box.querySelector<HTMLSelectElement>("#ask-provider")!;
  const model = box.querySelector<HTMLInputElement>("#ask-model")!, models = box.querySelector("datalist")!;
  const key = box.querySelector<HTMLInputElement>("#ask-key")!, note = box.querySelector<HTMLElement>("#ask-note")!;
  const said = note.textContent;  // about keys
  const keys: Record<string, string> = {}, picked: Record<string, string> = {};
  for (const [id, p] of Object.entries(PROVIDERS)) provider.append(new Option(p.name, id));
  const connection = (): DirectConnection => {
    const id = provider.value, m = model.value.trim() || PROVIDERS[id].model;
    const settings = { key: key.value.trim() || "none", system_prompt: SYSTEM, model: m };
    if (id === "claude") return { claude: { ...settings, max_tokens: 16000 } };
    if (id === "openAI") return { openAI: { key: settings.key, chat: { instructions: SYSTEM, model: m } } };  // its Responses API
    return { [id]: settings };
  };
  const show = () => {  // the key field and model for the provider picked
    const p = PROVIDERS[provider.value];
    key.hidden = !p.key;
    key.placeholder = p.key ? `Your ${p.key}` : "";
    key.value = keys[provider.value] ?? "";
    models.replaceChildren(...(p.models ?? []).map((m) => new Option(m, m)));
    // empty unless the visitor typed one: the model that answers shows as the placeholder,
    // and a browser lists a box's suggestions only when they match what is typed
    model.value = picked[provider.value] ?? "";
    model.placeholder = p.models ? `${p.model} (pick or type another)` : `${p.model} (or type another)`;
    note.textContent = p.note ?? said;
  };
  let chat: DeepChat | undefined, timer = 0, waiting = false;  // a request out, its reply to come
  const make = () => {
    if (waiting) return again();  // a new element would never show the reply
    const was = chat;
    chat = document.createElement("deep-chat") as DeepChat;
    const history = (was?.getMessages() ?? []).filter((m) => (m.role === "user" || m.role === "ai") && m.text);
    // replies whole, not streamed: Deep Chat's streams lose an error sent before any text
    Object.assign(chat, { ...LOOK, ...(history.length ? { history } : {}), directConnection: connection(),
      // before each request: the layer's context in the message; Claude's effort, and a
      // request it declines re-run on the model Anthropic recommends
      requestInterceptor: (details: RequestDetails) => {
        const p = PROVIDERS[provider.value];
        if (p.key && !key.value.trim()) return { error: `Paste your ${p.key} above first: it stays in this tab, for this visit.` };
        try {
          prefixLast(details.body, `<context>\n${hooks.context()}\n</context>\n\n`);
        } catch (e) {
          return { error: String((e as Error).message ?? e) };  // the page has no layer to describe yet
        }
        if (provider.value === "claude" && p.models!.includes(details.body.model)) {
          details.body.output_config = { effort: "medium" };
          if (!details.body.model.includes("haiku")) {
            details.body.fallbacks = "default";
            details.headers = { ...details.headers, "anthropic-beta": "server-side-fallback-2026-07-01" };
          }
        }
        waiting = true;
        window.setTimeout(() => { waiting = false; }, 120_000);  // a reply that never comes
        return details;
      },
      onMessage: ({ message, isHistory }: { message: { role?: string; text?: string }; isHistory: boolean }) => {
        if (!isHistory && message.role !== "user") waiting = false;
        const reply = !isHistory && message.role === "ai" && message.text ? message.text : null;
        const code = reply ? replyCode(reply) : null;
        if (code) hooks.put(code);
        const listed = reply ? replyControls(reply) : null;
        if (listed && (listed.items.length || listed.errors.length)) hooks.controls(listed.items, listed.errors);
      },
      onError: () => { waiting = false; },
    });
    (was ?? box.querySelector(".chat")!).replaceWith(chat);
  };
  const again = () => { clearTimeout(timer); timer = window.setTimeout(make, 300); };  // as the key or model is typed
  provider.addEventListener("change", () => { clearTimeout(timer); show(); make(); });
  model.addEventListener("input", () => { picked[provider.value] = model.value.trim(); again(); });
  key.addEventListener("input", () => { keys[provider.value] = key.value.trim(); again(); });
  show();
  make();
}

/** How the chat looks: the page's dark colours. */
const LOOK = {
  errorMessages: { displayServiceErrorMessages: true },
  introMessage: { text: "Say what this layer should show, e.g. \"threshold it with a slider and number the connected pieces\". The code I write replaces the code above and runs. I can also add sliders over the pipeline's own settings, e.g. \"a slider for the smallest size\"." },
  textInput: { placeholder: { text: "What should the code do?" }, styles: { container: { backgroundColor: "#0e1014", border: "1px solid #262c36", color: "#e7e9ec" } } },
  chatStyle: { width: "100%", height: "380px", backgroundColor: "#0e1014", border: "1px solid #262c36", borderRadius: "6px", fontSize: "13px", fontFamily: "system-ui, sans-serif" },
  messageStyles: {
    default: {
      shared: { bubble: { maxWidth: "92%", padding: "6px 9px", lineHeight: "1.45" } },
      ai: { bubble: { backgroundColor: "#161a20", color: "#e7e9ec" } },
      user: { bubble: { backgroundColor: "#7ab0ff", color: "#081225" } },
    },
    intro: { bubble: { backgroundColor: "#161a20", color: "#939cab" } },
    error: { bubble: { backgroundColor: "#2a1414", color: "#ff8a80" } },
  },
  auxiliaryStyle: "pre { white-space: pre-wrap; font-size: 11px; } code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }",
};
