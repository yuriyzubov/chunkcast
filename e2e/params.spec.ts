// "All parameters" on the pipeline page: a field for each parameter of each op of the demo's
// views, from chunkmirage's schema. A value typed there computes the view again (served under
// a new name) and moves the card's own slider over the same parameter; a value the schema does
// not allow is marked and changes nothing. The contacts demo reads OpenOrganelle's data from S3.
import { expect, test } from "@playwright/test";

test("a parameter's field computes its view again; a value out of bounds changes nothing", async ({ page }) => {
  await page.goto("/pipeline.html?card=contacts");
  const params = page.locator("#params");
  // threshold (3) and label (2) for mito, threshold for er, contacts (4) and label for contacts
  await expect(params.locator("summary")).toHaveText("All parameters (14)");
  await params.locator("summary").click();
  const field = (group: string, name: string) =>
    params.locator("fieldset", { has: page.locator("legend", { hasText: group }) }).locator("label.param", { has: page.getByText(name, { exact: true }) }).locator("input, select");
  await expect(page.locator("#counts")).toContainText(/Chunks computed here: [1-9]/);
  const served = () => page.evaluate(() => Object.keys((window as any).engine.infos));

  const distance = field("contacts · contacts", "distance");
  await expect(distance).toHaveValue("12");
  await distance.fill("20");
  await distance.dispatchEvent("change");
  await expect(page.locator("label.control output")).toHaveText("20 nm");  // the card's slider follows
  await expect.poll(served).toContainEqual(expect.stringMatching(/^contacts~\d+$/));

  const minSize = field("mito · label", "min_size");
  await minSize.fill("-5");
  await minSize.dispatchEvent("change");
  await expect(minSize).toHaveClass(/bad/);
  await expect(minSize).toHaveAttribute("title", "min_size is at least 0");
  expect(await served()).not.toContainEqual(expect.stringMatching(/^mito~/));
  await expect(page.locator("#counts")).not.toContainText("failed");
});
