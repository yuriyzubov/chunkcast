// The pipeline page keeps its state in its address: a reload opens it as it was (the
// parameters changed, the viewer's camera, the Python, which runs again), and the address
// opened in another tab is a link, whose Python shows and waits for "Run it". The contacts
// demo reads OpenOrganelle's data from S3; the Mandelbulb demo computes its source in the page.
import { expect, test, type Page } from "@playwright/test";

const stateIn = (page: Page) => expect.poll(() => new URL(page.url()).hash).toMatch(/^#state=/);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const viewer = (page: Page) => page.frameLocator("#ng").locator("body").evaluate(() => (window as any).viewer.state.toJSON());

test("a reload keeps the parameters changed and the viewer's camera", async ({ page }) => {
  await page.goto("/pipeline.html?card=contacts");
  await expect(page.locator("#counts")).toContainText(/Chunks computed here: [1-9]/);
  const slider = page.locator("label.control input");
  await slider.fill("20");
  await slider.dispatchEvent("change");
  await expect(page.locator("label.control output")).toHaveText("20 nm");
  await page.frameLocator("#ng").locator("body").evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).viewer.navigationState.zoomFactor.value = 3;
  });
  await stateIn(page);
  await expect.poll(async () => decodeURIComponent(new URL(page.url()).hash)).toContain('"crossSectionScale":3');

  await page.reload();
  await expect(page.locator("label.control output")).toHaveText("20 nm");
  await expect.poll(() => page.evaluate(() => Object.keys((window as any).engine.infos)))  // eslint-disable-line @typescript-eslint/no-explicit-any
    .toContainEqual(expect.stringMatching(/^contacts~\d+$/));
  expect((await viewer(page)).crossSectionScale).toBe(3);
  await expect(page.locator("#counts")).not.toContainText("failed");
});

test("Python runs again on a reload, and waits for \"Run it\" in a link", async ({ page, context }) => {
  const code = "def apply(block):\n    print('ran')\n    return block\n";
  await page.goto(`/pipeline.html?card=mandelbulb#python=${encodeURIComponent(JSON.stringify({ slice: { op: "python", code } }))}`);
  await expect(page.locator("#code-trust")).toBeVisible();  // a link's Python: shown, not run
  await page.locator("#code-run").click();
  await expect(page.locator("#code-output")).toContainText("ran");
  await stateIn(page);
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain('"python":{"slice"');

  await page.reload();  // this tab's own state: the Python runs at once
  await expect(page.locator("#code-trust")).toBeHidden();
  await expect(page.locator("#code-output")).toContainText("ran");

  const other = await context.newPage();  // the same address in another tab: a link
  await other.goto(page.url());
  await expect(other.locator("#code-trust")).toBeVisible();
  await expect(other.locator(".cm-content")).toContainText("print('ran')");
  await expect(other.locator("#counts")).toContainText(/Chunks computed here: [1-9]/);
  await expect(other.locator("#code-output")).toBeHidden();  // not run
});
