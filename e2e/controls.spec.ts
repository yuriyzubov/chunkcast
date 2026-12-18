// Controls the chat adds, on the pipeline page: a control the schema allows becomes a slider
// under the card's, which computes its view again and moves the same parameter's field in
// "All parameters"; one it does not allow is refused, saying why. The controls are in the
// page's state: a reload brings them back, and taking one away takes it out. The controls
// come through the page's hook, as a reply's ```controls block does (no model in a test).
// The contacts demo reads OpenOrganelle's data from S3.
import { expect, test } from "@playwright/test";

test("the chat's controls are checked, shown, kept in the address and taken away", async ({ page }) => {
  await page.goto("/pipeline.html?card=contacts");
  await expect(page.locator("#counts")).toContainText(/Chunks computed here: [1-9]/);
  await page.evaluate(() => (window as any).addControls([  // eslint-disable-line @typescript-eslint/no-explicit-any
    { view: "mito", op: 1, param: "min_size", label: "Smallest mito", min: 0, max: 500 },
    { view: "contacts", op: 0, param: "radius", label: "Contact radius", min: 1, max: 10 },
    { view: "er", op: 0, param: "low" },  // the schema gives no range
  ]));
  const chat = page.locator("label.control.chat"), size = chat.first();
  await expect(chat).toHaveCount(2);
  await expect(size.locator("span")).toHaveText("Smallest mito");
  await expect(size.locator("output")).toHaveText("50");  // the card's value
  await expect(chat.nth(1).locator("output")).toHaveText("3");  // the card sets none: the op's default
  await expect(page.locator("#state")).toContainText("Added 2 controls from the chat. Refused: give low a min and a max: the schema gives no range.");

  await size.locator("input").fill("200");
  await size.locator("input").dispatchEvent("change");
  const params = page.locator("#params");
  await params.locator("summary").click();
  const field = params.locator("fieldset", { has: page.locator("legend", { hasText: "mito · label" }) })
    .locator("label.param", { has: page.getByText("min_size", { exact: true }) }).locator("input");
  await expect(field).toHaveValue("200");  // the same parameter's field follows
  await expect.poll(() => page.evaluate(() => Object.keys((window as any).engine.infos)))  // eslint-disable-line @typescript-eslint/no-explicit-any
    .toContainEqual(expect.stringMatching(/^mito~\d+$/));
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain('"controls":[{"view":"mito"');

  await page.reload();
  await expect(chat).toHaveCount(2);
  await expect(size.locator("output")).toHaveText("200");
  await size.locator("button").click();
  await expect(chat).toHaveCount(1);
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain('"controls":[{"view":"contacts"');
  await expect(page.locator("#counts")).not.toContainText("failed");
});
