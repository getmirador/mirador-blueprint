import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Page } from "playwright";
import { commitAll, gitOrThrow, headOf } from "../harness/git.ts";
import { BROWSER, drag, edgeOn, nodeOn, screenOf, startUiSession, waitUntil, type UiSession } from "./helpers.ts";

const BOARD = "docs/arch.board.json";
const AGAINST_HEAD = "+1 added, ~3 modified, −2 removed";
const AGAINST_MAIN = "+3 added, ~3 modified, −2 removed";
const AGAINST_V1 = "+10 added, ~2 modified, −2 removed, title: “Checkout v1” → “Checkout”";

const compareButton = (page: Page) => page.locator(".bp-topbar").getByRole("button", { name: /^Compare/ });
const comparison = (page: Page) => page.getByRole("region", { name: "Comparison" });
const ghost = (page: Page, id: string) => page.locator(`.bp-canvas [data-ghost-id="${id}"]`);
const ghosts = (page: Page) => page.locator(".bp-canvas [data-ghost-id]");
const marked = (page: Page) => page.locator(".bp-canvas :is(.tone-added, .tone-modified, .tone-removed)");

async function pickRef(page: Page, ref: string) {
  await compareButton(page).click();
  await page.getByRole("dialog", { name: "Compare with" }).locator(`[data-ref="${ref}"]`).click();
}

async function typeRef(page: Page, ref: string) {
  await compareButton(page).click();
  const input = page.getByRole("dialog", { name: "Compare with" }).getByRole("textbox", { name: "Branch, tag or commit" });
  await input.fill(ref);
  await input.press("Enter");
}

/** Waits until the comparison strip says exactly `text`. */
async function summaryIs(page: Page, text: string) {
  try {
    await page.waitForFunction((wanted) => document.querySelector(".bp-diffbar .bp-diff-summary")?.textContent === wanted, text, { timeout: 5000 });
  } catch {
    throw new Error(`The comparison says ${JSON.stringify(await page.locator(".bp-diffbar").textContent())}, not ${JSON.stringify(text)}`);
  }
}

const tooltipOf = (page: Page, selector: string) => page.locator(`${selector} > title`).textContent();
const strokeOf = (page: Page, selector: string) => page.locator(selector).first().evaluate((element) => getComputedStyle(element).stroke);

describe(`comparing the board with a git ref (${BROWSER})`, () => {
  let ui: UiSession;

  beforeAll(async () => {
    ui = await startUiSession({ git: true });
  });

  afterAll(async () => {
    await ui.close();
  });

  test("Compare is off at first; against HEAD it marks what was added, changed and removed, with what changed in the tooltips", async () => {
    const page = await ui.openBoard(BOARD);
    await compareButton(page).waitFor();
    expect(await compareButton(page).textContent()).toBe("Compare ▾");
    expect(await comparison(page).count()).toBe(0);
    expect(await marked(page).count()).toBe(0);

    await pickRef(page, "HEAD");
    await summaryIs(page, AGAINST_HEAD);
    expect(await compareButton(page).textContent()).toBe("Compare: HEAD ▾");
    const head = headOf(ui.harness.folder);
    expect(await comparison(page).locator("code").textContent()).toBe(head.slice(0, 7));
    expect(ui.harness.gitReads).toContainEqual({ ref: head, path: BOARD });
    expect(ui.harness.storage.get("blueprint:diff-ref")).toBe("HEAD");

    expect(await nodeOn(page, "caption").getAttribute("class")).toContain("tone-added");
    expect(await tooltipOf(page, '.bp-canvas [data-node-id="caption"]')).toBe("Added since HEAD");
    expect(await nodeOn(page, "orders-db").getAttribute("class")).toContain("tone-modified");
    expect(await tooltipOf(page, '.bp-canvas [data-node-id="orders-db"]')).toBe("Changed since HEAD: Label changed: “Orders” → “Orders DB”");
    expect(await tooltipOf(page, '.bp-canvas [data-node-id="stripe"]')).toBe("Changed since HEAD: Moved");
    expect(await edgeOn(page, "user-api").getAttribute("class")).toContain("tone-modified");
    expect(await tooltipOf(page, '.bp-canvas .bp-edge[data-edge-id="user-api"]')).toBe("Changed since HEAD: Label: “HTTP” → “HTTPS”");
    expect(await nodeOn(page, "api").getAttribute("class")).not.toContain("tone-");

    expect(await ghost(page, "queue").getAttribute("class")).toContain("tone-removed");
    expect(await ghost(page, "api-queue").getAttribute("class")).toContain("tone-removed");
    expect(await nodeOn(page, "queue").count()).toBe(0);
    expect(await tooltipOf(page, '.bp-canvas [data-ghost-id="queue"]')).toBe("Removed since HEAD");

    expect(await strokeOf(page, '.bp-canvas [data-node-id="caption"] .bp-ring')).toBe("rgb(46, 158, 107)");
    expect(await strokeOf(page, '.bp-canvas [data-node-id="orders-db"] .bp-ring')).toBe("rgb(196, 117, 31)");
    expect(await strokeOf(page, '.bp-canvas [data-ghost-id="queue"] .shape')).toBe("rgb(217, 61, 66)");
    await page.close();
  });

  test("the marks keep their tones in the dark theme", async () => {
    const page = await ui.openBoard(BOARD, { theme: "dark" });
    await pickRef(page, "HEAD");
    await summaryIs(page, AGAINST_HEAD);
    expect(await strokeOf(page, '.bp-canvas [data-node-id="caption"] .bp-ring')).toBe("rgb(63, 181, 127)");
    expect(await strokeOf(page, '.bp-canvas [data-node-id="orders-db"] .bp-ring')).toBe("rgb(235, 162, 74)");
    expect(await strokeOf(page, '.bp-canvas [data-ghost-id="queue"] .shape')).toBe("rgb(236, 93, 98)");
    expect(await strokeOf(page, '.bp-canvas [data-ghost-id="api-queue"] .line')).toBe("rgb(236, 93, 98)");
    await page.close();
  });

  test("editing while comparing updates the marks and counts at once", async () => {
    const page = await ui.openBoard(BOARD);
    await pickRef(page, "HEAD");
    await summaryIs(page, AGAINST_HEAD);

    await page.keyboard.press("b");
    const empty = await screenOf(page, { x: 1000, y: 520 });
    await page.mouse.click(empty.x, empty.y);
    await page.locator(".bp-inline-editor").waitFor();
    await page.keyboard.press("Escape");
    await summaryIs(page, "+2 added, ~3 modified, −2 removed");
    expect(await nodeOn(page, "box").getAttribute("class")).toContain("tone-added");

    const worker = await screenOf(page, { x: 80, y: 360 });
    await page.mouse.click(worker.x, worker.y);
    await page.keyboard.press("Delete");
    await summaryIs(page, "+2 added, ~3 modified, −3 removed");
    await ghost(page, "rect-box").waitFor({ state: "attached" });
    expect(await nodeOn(page, "rect-box").count()).toBe(0);

    ui.harness.undo();
    await summaryIs(page, "+2 added, ~3 modified, −2 removed");
    expect(await ghost(page, "rect-box").count()).toBe(0);
    expect(await nodeOn(page, "rect-box").getAttribute("class")).not.toContain("tone-");

    const shopper = await screenOf(page, { x: 60, y: 120 });
    await drag(page, shopper, { x: shopper.x, y: shopper.y + 60 });
    await summaryIs(page, "+2 added, ~4 modified, −2 removed");
    expect(await tooltipOf(page, '.bp-canvas [data-node-id="user"]')).toBe("Changed since HEAD: Moved");
    expect(await comparison(page).locator(".bp-diff-summary").getAttribute("title")).toBe("2 of the modified only moved or were resized");
    await page.close();
  });

  test("Show removed hides the ghosts and brings them back; ghosts never take the pointer", async () => {
    const page = await ui.openBoard(BOARD);
    await pickRef(page, "HEAD");
    await summaryIs(page, AGAINST_HEAD);
    const toggle = comparison(page).getByRole("button", { name: "Show removed" });
    expect(await toggle.getAttribute("aria-pressed")).toBe("true");
    expect(await ghosts(page).count()).toBe(2);
    await toggle.click();
    expect(await toggle.getAttribute("aria-pressed")).toBe("false");
    expect(await ghosts(page).count()).toBe(0);
    await summaryIs(page, AGAINST_HEAD);
    await toggle.click();
    expect(await ghosts(page).count()).toBe(2);

    const onQueue = await screenOf(page, { x: 900, y: 460 });
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[data-ghost-id]") ?? null, onQueue)).toBeNull();
    await page.keyboard.press("b");
    await page.mouse.click(onQueue.x, onQueue.y);
    await page.locator(".bp-inline-editor").waitFor();
    await page.keyboard.press("Escape");
    await summaryIs(page, "+2 added, ~3 modified, −2 removed");
    expect(await nodeOn(page, "box").getAttribute("class")).toContain("tone-added");
    await page.close();
  });

  test("a tag, a branch, a typed ref, and one that doesn't exist", async () => {
    const page = await ui.openBoard(BOARD);
    await compareButton(page).click();
    const offered = await page.getByRole("dialog", { name: "Compare with" }).locator("[data-ref]").evaluateAll((items) => items.map((item) => item.getAttribute("data-ref")));
    expect(offered).toEqual(["off", "HEAD", "main", "v1.1", "v1.0"]);
    await page.keyboard.press("Escape");
    expect(await page.getByRole("dialog", { name: "Compare with" }).count()).toBe(0);

    await pickRef(page, "v1.0");
    await summaryIs(page, AGAINST_V1);
    await ghost(page, "legacy").waitFor({ state: "attached" });
    expect(await tooltipOf(page, '.bp-canvas [data-node-id="api"]')).toBe("Changed since v1.0: Container: top level → “AWS VPC”");

    await pickRef(page, "main");
    await summaryIs(page, AGAINST_MAIN);
    expect(await ghost(page, "legacy").count()).toBe(0);

    await typeRef(page, "HEAD~1");
    await summaryIs(page, AGAINST_MAIN);
    expect(await compareButton(page).textContent()).toBe("Compare: HEAD~1 ▾");

    await typeRef(page, "nonexistent");
    const problem = comparison(page).locator(".bp-diff-problem");
    await problem.waitFor();
    expect(await problem.textContent()).toBe("Ref 'nonexistent' not found");
    expect(await marked(page).count()).toBe(0);
    expect(await ghosts(page).count()).toBe(0);

    await compareButton(page).click();
    const dialog = page.getByRole("dialog", { name: "Compare with" });
    expect(await dialog.locator('[data-ref="nonexistent"]').getAttribute("aria-pressed")).toBe("true");
    await dialog.getByRole("textbox", { name: "Branch, tag or commit" }).fill("two words");
    expect(await dialog.getByRole("button", { name: "Compare", exact: true }).isDisabled()).toBe(true);
    expect(await dialog.locator(".bp-note").textContent()).toContain("no spaces or colons");
    await page.keyboard.press("Escape");

    await comparison(page).getByRole("button", { name: "Close comparison" }).click();
    expect(await comparison(page).count()).toBe(0);
    expect(await compareButton(page).textContent()).toBe("Compare ▾");
    expect(ui.harness.storage.get("blueprint:diff-ref")).toBe("off");
    await page.close();
  });

  test("a board git hasn't seen is new, a baseline that doesn't parse says so, and the comparison follows the open board", async () => {
    const page = await ui.openBoard(BOARD);
    await pickRef(page, "HEAD");
    await summaryIs(page, AGAINST_HEAD);

    const open = async (file: string, title: string) => {
      await page.getByRole("button", { name: "Boards ▾" }).click();
      await page.getByRole("menu", { name: "Boards" }).locator(`[data-board="${file}"]`).first().click();
      await waitUntil(() => ui.harness.opens.at(-1) === file, `${file} is opened`);
      await page.waitForFunction((wanted) => (document.querySelector('[aria-label="Board title"]') as HTMLInputElement | null)?.value === wanted, title);
    };

    await open("docs/fresh.board.json", "Fresh");
    await summaryIs(page, "New board (not at HEAD)");
    expect(await nodeOn(page, "only").getAttribute("class")).toContain("tone-added");
    expect(await ghosts(page).count()).toBe(0);

    await open("docs/broken.board.json", "Fixed");
    const problem = comparison(page).locator(".bp-diff-problem");
    await problem.waitFor();
    expect(await problem.textContent()).toStartWith("The board at HEAD can't be read: This .board.json isn't valid JSON");
    expect(await marked(page).count()).toBe(0);

    await open("team.board.json", "Team");
    await summaryIs(page, "No changes vs HEAD");
    expect(await marked(page).count()).toBe(0);

    const readsBefore = ui.harness.gitReads.length;
    await open(BOARD, "Checkout");
    await summaryIs(page, AGAINST_HEAD);
    expect(ui.harness.gitReads.length).toBe(readsBefore);
    await page.close();
  });

  test("the chosen ref is kept in the app's storage and comes back when the view opens again", async () => {
    ui.harness.storage.set("blueprint:diff-ref", "v1.1");
    const page = await ui.openBoard(BOARD, { keepStoredView: true });
    await summaryIs(page, AGAINST_MAIN);
    expect(await compareButton(page).textContent()).toBe("Compare: v1.1 ▾");
    ui.harness.storage.delete("blueprint:diff-ref");
    await page.close();
  });

  test("the list of changes selects what changed; Ask about changes sends the question with the changes in words", async () => {
    const page = await ui.openBoard(BOARD);
    await pickRef(page, "HEAD");
    await summaryIs(page, AGAINST_HEAD);

    await comparison(page).getByRole("button", { name: "Changes ▾" }).click();
    const list = page.getByRole("menu", { name: "Changes" });
    const listed = await list.locator("[data-change-id]").evaluateAll((items) => items.map((item) => [item.getAttribute("data-change-id"), (item as HTMLButtonElement).disabled]));
    expect(listed).toEqual([
      ["orders-db", false],
      ["stripe", false],
      ["caption", false],
      ["user-api", false],
      ["queue", true],
      ["api-queue", true],
    ]);
    await list.locator('[data-change-id="orders-db"]').click();
    await page.waitForFunction(() => document.querySelector('.bp-canvas [data-node-id="orders-db"]')?.classList.contains("selected"));

    await comparison(page).getByRole("button", { name: "Ask about changes" }).click();
    const question = page.getByRole("textbox", { name: "Question for the agent" });
    await question.fill("Is dropping the queue safe?");
    await question.press("Enter");
    await waitUntil(() => ui.harness.prompts.length > 0, "the question is sent");
    const prompt = ui.harness.prompts.at(-1)!;
    expect(prompt).toStartWith(`Is dropping the queue safe?\n\n${BOARD} compared with HEAD: ${AGAINST_HEAD}.\n`);
    expect(prompt).toContain("- Removed box “Order queue” (queue)");
    expect(prompt).toContain("- Changed cylinder “Orders DB” (orders-db): Label changed: “Orders” → “Orders DB”");
    await page.close();
  });

  test("when HEAD or a tag moves, the comparison follows", async () => {
    const page = await ui.openBoard(BOARD);
    await pickRef(page, "HEAD");
    await summaryIs(page, AGAINST_HEAD);

    commitAll(ui.harness.folder, "Commit the board", "2026-04-05T10:00:00Z");
    ui.harness.gitChanged();
    await summaryIs(page, "No changes vs HEAD");
    expect(await comparison(page).locator("code").textContent()).toBe(headOf(ui.harness.folder).slice(0, 7));
    expect(await marked(page).count()).toBe(0);

    await pickRef(page, "v1.1");
    await summaryIs(page, AGAINST_MAIN);
    gitOrThrow(ui.harness.folder, ["tag", "--force", "v1.1", "HEAD"]);
    ui.harness.gitChanged();
    await summaryIs(page, "No changes vs v1.1");
    await page.close();
  });

  test("leaves no errors in the page, and the host refused nothing", () => {
    expect(ui.pageErrors).toEqual([]);
    expect(ui.harness.applied.filter(({ error }) => error !== undefined)).toEqual([]);
  });
});

describe(`outside a git repository (${BROWSER})`, () => {
  let ui: UiSession;

  beforeAll(async () => {
    ui = await startUiSession();
  });

  afterAll(async () => {
    await ui.close();
  });

  test("Compare stays hidden, even with a ref kept from before", async () => {
    ui.harness.storage.set("blueprint:diff-ref", "HEAD");
    const page = await ui.openBoard(BOARD, { keepStoredView: true });
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(200);
    expect(await compareButton(page).count()).toBe(0);
    expect(await comparison(page).count()).toBe(0);
    expect(await marked(page).count()).toBe(0);
    await page.close();
  });

  test("leaves no errors in the page", () => {
    expect(ui.pageErrors).toEqual([]);
  });
});
