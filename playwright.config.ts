// The pages in a real browser (headless Chromium): `npm run e2e`. Playwright
// starts Vite's dev server, as `npm run dev` does (Neuroglancer comes from appspot through its
// proxy, Pyodide from its CDN, so the tests need the network); `npx playwright install
// chromium-headless-shell` fetches the browser once. Headless Chromium has JSPI but no WebGPU
// unless asked: the project "webgpu" runs e2e/gpu.spec.ts with SwiftShader, a WebGPU adapter in
// software, so the GPU code is checked without a GPU; "chromium" runs every test without WebGPU.
import { defineConfig } from "@playwright/test";

const PORT = 5175;

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,  // a page loads Pyodide and numpy before its first chunk
  expect: { timeout: 90_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    {
      name: "webgpu",
      testMatch: "gpu.spec.ts",
      use: { browserName: "chromium", launchOptions: { args: ["--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader"] } },
    },
  ],
  webServer: { command: `npx vite --port ${PORT} --strictPort`, url: `http://localhost:${PORT}/pipeline.html`, reuseExistingServer: !process.env.CI },
});
