// The bench's server: serves gpu.html, and writes what the page POSTs to ./save?name=<name>
// into out/<name>.json beside this file. Run with `npm run dev` in bench/.
import { defineConfig, type Plugin } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "out");

const save: Plugin = {
  name: "save-results",
  configureServer(server) {
    server.middlewares.use("/save", (req, res) => {
      const name = new URL(req.url ?? "", "http://x").searchParams.get("name") ?? "";
      if (req.method !== "POST" || !/^[a-z0-9_]+$/.test(name)) { res.statusCode = 400; return res.end(); }
      const file = join(OUT, `${name}.json`);
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        JSON.parse(text);  // refuse what is not JSON
        mkdirSync(OUT, { recursive: true });
        writeFileSync(file, text);
        res.end(file);
      });
    });
  },
};

export default defineConfig({
  plugins: [save],
  worker: { format: "es" },
  server: { port: 5174, strictPort: true },
});
