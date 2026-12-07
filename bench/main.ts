// The page: starts the worker for the run picked, shows its log, and sends the result to the
// server (vite.config.ts), which writes it to out/<name>.json; a download link as well, if
// the server cannot be reached.
import type { FromWorker, RunRequest } from "./worker";

const SIGMAS = [0.5, 1, 2, 4, 8, 16];
const RUNS: Record<string, RunRequest> = {
  step1: {
    name: "step1", options: ["a", "b", "c"], sigmas: SIGMAS, n: 128, warmup: 3, repeats: 10,
    question: "For one chunk, how long does each option take, and how does the time change as the kernel becomes heavier?",
  },
  jspi: {
    name: "step2_jspi", options: ["b", "b-sync"], sigmas: SIGMAS, n: 128, warmup: 3, repeats: 10,
    question: "Does run_sync (JSPI) work in this browser, and does waiting for the GPU with it cost more than with await?",
  },
};
const log = document.getElementById("log")!;
const say = (text: string) => { log.textContent += `${text}\n`; };
const buttons = [...document.querySelectorAll<HTMLButtonElement>("button[data-run]")];

for (const button of buttons) button.onclick = () => {
  const req = RUNS[button.dataset.run!];
  for (const b of buttons) b.disabled = true;
  log.textContent = "";
  document.querySelector("a[download]")?.remove();
  const started = performance.now();
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = async ({ data: m }: MessageEvent<FromWorker>) => {
    if (m.type === "log") return say(m.text);
    worker.terminate();
    for (const b of buttons) b.disabled = false;
    if (m.type === "error") return say(`Failed: ${m.text}`);
    say(`Done in ${((performance.now() - started) / 1000).toFixed(0)} s.`);
    const body = JSON.stringify(m.result, null, 1);
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([body], { type: "application/json" })), download: `${req.name}.json`, textContent: `Download ${req.name}.json` });
    log.after(link);
    try {
      const res = await fetch(`./save?name=${req.name}`, { method: "POST", body });
      say(res.ok ? `Saved: ${await res.text()}` : `The server did not save it (${res.status}): use the link below.`);
    } catch { say("The server could not be reached: use the link below."); }
  };
  worker.postMessage(req);
};
