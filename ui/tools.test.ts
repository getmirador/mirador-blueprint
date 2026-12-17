import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Page } from "playwright";
import { exportToExcalidraw } from "../core/excalidraw.ts";
import { boardNode, BROWSER, drag, screenOf, startUiSession, waitUntil, type UiSession } from "./helpers.ts";

describe(`tools, keys, layout, paste and banners (${BROWSER})`, () => {
  let ui: UiSession;
  let page: Page;
  let start = 0;

  const applied = () => ui.harness.applied.slice(start).filter(({ author }) => author === "you");
  const operations = () => applied().map(({ operation }) => operation);

  beforeAll(async () => {
    ui = await startUiSession();
  });

  afterAll(async () => {
    await ui.close();
  });

  async function open(file?: string) {
    page = await ui.openBoard(file);
    start = ui.harness.applied.length;
    return page;
  }

  const at = (x: number, y: number) => screenOf(page, { x, y });

  const creations = [
    { key: "g", made: { kind: "container", label: "Group" } },
    { key: "s", made: { kind: "sticky", label: "Note" } },
    { key: "t", made: { kind: "text", label: "Text" } },
  ];
  for (const { key, made } of creations) {
    test(`the ${made.kind} tool (${key.toUpperCase()}) adds a ${made.kind} where clicked`, async () => {
      await open();
      await page.keyboard.press(key);
      const point = await at(1000, 480);
      await page.mouse.click(point.x, point.y);
      await waitUntil(() => applied().length === 1, `the ${made.kind} is added`);
      expect(operations()[0]).toMatchObject({ op: "add_node", ...made });
      expect(applied()[0]!.error).toBeUndefined();
      await page.locator(".bp-inline-editor").waitFor();
      await page.keyboard.press("Escape");
      expect(await page.getByRole("button", { name: "Select", exact: true }).getAttribute("aria-pressed")).toBe("true");
      await page.close();
    });
  }

  test("the Box shape picker sets the shape the Box tool draws, and a drag sets its size", async () => {
    await open();
    await page.getByRole("combobox", { name: "Box shape" }).selectOption("diamond");
    await page.keyboard.press("b");
    await drag(page, await at(900, 420), await at(1061, 501));
    await waitUntil(() => applied().length === 1, "the box is added");
    expect(operations()[0]).toEqual({ op: "add_node", id: "box", kind: "box", shape: "diamond", label: "Box", x: 900, y: 420, width: 160, height: 80 });
    await page.keyboard.press("Escape");
    await page.close();
  });

  test("the Arrow tool (A) draws an arrow from the node pressed to the node let go on", async () => {
    await open();
    await page.keyboard.press("a");
    await drag(page, await at(60, 120), await at(60, 350));
    await waitUntil(() => applied().length === 1, "the arrow is added");
    expect(operations()[0]).toEqual({ op: "add_edge", id: "user-to-rect-box", from: "user", to: "rect-box" });
    await page.close();
  });

  test("⌘A selects everything, arrow keys nudge what is selected by a grid step and Shift by one", async () => {
    await open();
    await page.locator(".bp-canvas").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("ControlOrMeta+a");
    await waitUntil(() => ui.harness.selections.at(-1)?.startsWith("Selected on the board: 10 nodes and 5 edges.") === true, "everything is selected");
    await page.keyboard.press("Escape");
    await waitUntil(() => ui.harness.selections.at(-1) === null, "the selection is cleared");

    const api = await at(320, 100);
    await page.mouse.click(api.x, api.y);
    await page.keyboard.press("ArrowRight");
    await waitUntil(() => applied().length === 1, "the nudge is applied");
    await page.keyboard.press("Shift+ArrowDown");
    await waitUntil(() => applied().length === 2, "the fine nudge is applied");
    expect(operations()).toEqual([
      { op: "move_nodes", ids: ["api"], dx: 20, dy: 0 },
      { op: "move_nodes", ids: ["api"], dx: 0, dy: 1 },
    ]);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await waitUntil(() => applied().length === 5, "the quick nudges are applied");
    expect(boardNode(ui.harness, "api")).toMatchObject({ x: 200, y: 81 });
    await page.close();
  });

  test("Auto layout lays out the selected container's insides, or the whole board, without clipping inside the toolbar", async () => {
    await open();
    const header = await at(300, 15);
    await page.mouse.click(header.x, header.y);
    const trigger = page.getByRole("button", { name: "Auto layout ▾" });
    await trigger.click();
    const menu = page.getByRole("menu", { name: "Auto layout" });
    await menu.waitFor();
    const toolbar = page.getByRole("toolbar", { name: "Board tools" });
    const triggerBox = (await trigger.boundingBox())!;
    const toolbarBox = (await toolbar.boundingBox())!;
    const menuBox = (await menu.boundingBox())!;
    expect(menuBox.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height);
    expect(menuBox.y + menuBox.height).toBeGreaterThan(toolbarBox.y + toolbarBox.height + 40);
    expect(await toolbar.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);

    await page.getByRole("menuitem", { name: "Inside “AWS VPC”" }).click();
    await waitUntil(() => applied().length === 1, "the container is laid out");
    expect(operations()[0]).toEqual({ op: "auto_layout", direction: "right", parentId: "vpc" });

    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Auto layout ▾" }).click();
    await page.getByRole("menuitem", { name: "Top to bottom" }).click();
    await waitUntil(() => applied().length === 2, "the board is laid out");
    expect(operations()[1]).toEqual({ op: "auto_layout", direction: "down" });
    expect(applied().map(({ error }) => error)).toEqual([undefined, undefined]);
    await page.close();
  });

  test("pasting an Excalidraw drawing adds it to the board", async () => {
    ui.harness.load("team.board.json", { restore: true });
    const drawing = exportToExcalidraw(ui.harness.state().document);
    await open();
    await page.evaluate((text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
    }, drawing);
    await waitUntil(() => applied().length === 1, "the drawing is imported");
    expect(operations()[0]).toEqual({ op: "import_excalidraw", excalidraw: drawing, mode: "add" });
    expect(applied()[0]!.error).toBeUndefined();
    await page.close();
  });

  test("a task that fails says why, and the banner can be dismissed", async () => {
    await open();
    ui.harness.startTask("broken_check");
    const banner = page.locator('[data-task-state="failed"]');
    await banner.waitFor();
    expect(await banner.textContent()).toContain("Check the board failed: The board has no start node");
    await banner.getByRole("button", { name: "Dismiss" }).click();
    await banner.waitFor({ state: "detached" });
    await page.close();
  });

  test("a board whose file stopped parsing shows the problem and stays read-only until it parses again", async () => {
    await open();
    ui.harness.setProblem("Line 3: unexpected token");
    const alert = page.getByRole("alert");
    await alert.waitFor();
    expect(await alert.textContent()).toContain("Line 3: unexpected token");
    expect(await alert.textContent()).toContain("read-only until the file reads again");
    expect(await page.locator(".bp-canvas").getAttribute("data-read-only")).toBe("true");
    ui.harness.setProblem(null);
    await alert.waitFor({ state: "detached" });
    expect(await page.locator(".bp-canvas").getAttribute("data-read-only")).toBeNull();
    await page.close();
  });

  test("leaves no errors in the page, and the host refused nothing", () => {
    expect(ui.pageErrors).toEqual([]);
    expect(ui.harness.applied.filter(({ error }) => error !== undefined)).toEqual([]);
  });
});
