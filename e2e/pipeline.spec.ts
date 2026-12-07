// The pipeline page in a browser: a demo's Python computes its chunks in the engine's Pyodide
// workers, and Python of a link's that waits for JavaScript with run_sync (as a GPU call will)
// runs in them where the browser has JSPI. The Mandelbulb demo needs no data from the network:
// its source is computed in the page.
import { expect, test } from "@playwright/test";

const counts = (page: import("@playwright/test").Page) => page.locator("#counts");

test("a demo's Python computes chunks, and none fails", async ({ page }) => {
  await page.goto("/pipeline.html?card=mandelbulb");
  await expect(counts(page)).toContainText(/Chunks computed here: [1-9]/);
  await expect(counts(page)).not.toContainText("failed");
});

test("Python that waits for JavaScript with run_sync runs where the browser has JSPI", async ({ page }) => {
  const code = [
    "#uicontrol int band slider(min=2, max=32, default=8)",
    "import asyncio",
    "from pyodide.ffi import run_sync, can_run_sync",
    "",
    "",
    "def apply(block, band):",
    "    run_sync(asyncio.sleep(0.05))  # waits for JavaScript, as a GPU call will",
    "    print('JSPI:', can_run_sync())",
    "    return block // band * band",
  ].join("\n");
  await page.goto(`/pipeline.html?card=mandelbulb#python=${encodeURIComponent(JSON.stringify({ slice: { op: "python", code } }))}`);
  expect(await page.evaluate(() => "Suspending" in WebAssembly)).toBe(true);
  await page.locator("#code-run").click();  // a link's Python runs when the visitor says so
  await expect(page.locator("#code-output")).toContainText("JSPI: True");
  await expect(page.locator("#code-error")).toBeHidden();
  await expect(counts(page)).not.toContainText("failed");
});
