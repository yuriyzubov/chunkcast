// The page: starts the worker, shows its log, and sends the result to the server (vite.config.ts),
// which writes it to out/step1.json; a download link as well, if the server cannot be reached.
import type { FromWorker, RunRequest } from "./worker";

const REQUEST: RunRequest = { sigmas: [0.5, 1, 2, 4, 8, 16], n: 128, warmup: 3, repeats: 10 };
const log = document.getElementById("log")!;
const button = document.getElementById("run") as HTMLButtonElement;
const say = (text: string) => { log.textContent += `${text}\n`; };

button.onclick = () => {
  button.disabled = true;
  log.textContent = "";
  const started = performance.now();
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = async ({ data: m }: MessageEvent<FromWorker>) => {
    if (m.type === "log") return say(m.text);
    worker.terminate();
    button.disabled = false;
    if (m.type === "error") return say(`Failed: ${m.text}`);
    say(`Done in ${((performance.now() - started) / 1000).toFixed(0)} s.`);
    const body = JSON.stringify(m.result, null, 1);
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([body], { type: "application/json" })), download: "step1.json", textContent: "Download step1.json" });
    log.after(link);
    try {
      const res = await fetch("./save", { method: "POST", body });
      say(res.ok ? `Saved: ${await res.text()}` : `The server did not save it (${res.status}): use the link below.`);
    } catch { say("The server could not be reached: use the link below."); }
  };
  worker.postMessage(REQUEST);
};
