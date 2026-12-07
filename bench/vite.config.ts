// The bench's server: serves gpu.html, and writes what the page POSTs to ./save into
// out/step1.json beside this file. Run with `npm run dev` in bench/.
import { defineConfig, type Plugin } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "out", "step1.json");

const save: Plugin = {
  name: "save-results",
  configureServer(server) {
    server.middlewares.use("/save", (req, res) => {
      if (req.method !== "POST") { res.statusCode = 405; return res.end(); }
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        JSON.parse(text);  // refuse what is not JSON
        mkdirSync(dirname(OUT), { recursive: true });
        writeFileSync(OUT, text);
        res.end(OUT);
      });
    });
  },
};

export default defineConfig({
  plugins: [save],
  worker: { format: "es" },
  server: { port: 5174, strictPort: true },
});
