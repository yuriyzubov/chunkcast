// The GPU code the chat shows its model (src/prompt.ts) runs in the pipeline page: on the GPU
// in the project "webgpu" (SwiftShader, a WebGPU adapter in software), on the CPU without
// WebGPU (the project "chromium"), and computes its chunks either way; the line under the code
// says which.
import { expect, test } from "@playwright/test";
import { GPU_EXAMPLE } from "../src/prompt";

test("the chat's GPU example computes chunks, on the GPU where the browser has WebGPU", async ({ page }, info) => {
  const last = "    return gpu.host(a)";
  expect(GPU_EXAMPLE).toContain(last);
  const code = GPU_EXAMPLE.replace(last, `    print('array:', type(a).__name__)\n${last}`);
  await page.goto(`/pipeline.html?card=mandelbulb#python=${encodeURIComponent(JSON.stringify({ slice: { op: "python", code } }))}`);
  await page.locator("#code-run").click();  // a link's Python runs when the visitor says so
  const where = info.project.name === "webgpu" ? "WebGPUArray" : "ndarray";
  await expect(page.locator("#code-output")).toContainText(`array: ${where}`);
  // and the line under the code says so, for the level on screen: where the Python ran, its median time
  await expect(page.locator("#code-timing")).toContainText(new RegExp(`^(full resolution|level \\d+): \\d+ chunks? · ${info.project.name === "webgpu" ? "GPU" : "CPU"} · Python [\\d.]+ ms`, "m"));
  await expect(page.locator("#code-error")).toBeHidden();
  await expect(page.locator("#counts")).toContainText(/Chunks computed here: [1-9]/);
  await expect(page.locator("#counts")).not.toContainText("failed");
});
