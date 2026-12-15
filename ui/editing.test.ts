import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Page } from "playwright";
import { boardNode, BROWSER, drag, nodeOn, screenOf, startUiSession, waitUntil, type UiSession } from "./helpers.ts";

describe(`editing on the canvas (${BROWSER})`, () => {
  let ui: UiSession;
  let page: Page;
  let start = 0;

  /** What the view applied since the board opened. */
  const applied = () => ui.harness.applied.slice(start).filter(({ author }) => author === "you");
  const operations = () => applied().map(({ operation }) => operation);

  beforeAll(async () => {
    ui = await startUiSession();
  });

  afterAll(async () => {
    await ui.close();
  });

  async function open() {
    page = await ui.openBoard();
    start = ui.harness.applied.length;
    return page;
  }

  const at = (x: number, y: number) => screenOf(page, { x, y });

  test("dragging a node moves it on the grid with one move_nodes", async () => {
    await open();
    await drag(page, await at(320, 100), await at(363, 117));
    await waitUntil(() => applied().length === 1, "the move is applied");
    expect(operations()).toEqual([{ op: "move_nodes", positions: [{ id: "api", x: 280, y: 100 }] }]);
    expect(applied()[0]!.error).toBeUndefined();
    expect(boardNode(ui.harness, "api")).toMatchObject({ x: 280, y: 100, parentId: "vpc" });
    await page.close();
  });

  test("dragging a container by its header carries what it holds, while dragging and after", async () => {
    await open();
    const shape = nodeOn(page, "orders-db").locator(".shape").first();
    const before = (await shape.boundingBox())!;
    await page.mouse.move(...Object.values(await at(300, 15)) as [number, number]);
    await page.mouse.down();
    const to = await at(400, 75);
    await page.mouse.move(to.x, to.y, { steps: 8 });
    const during = (await shape.boundingBox())!;
    expect(Math.round(during.x - before.x)).toBe(100);
    expect(Math.round(during.y - before.y)).toBe(60);
    await page.mouse.up();
    await waitUntil(() => applied().length === 1, "the move is applied");
    expect(operations()).toEqual([{ op: "move_nodes", positions: [{ id: "vpc", x: 300, y: 60 }] }]);
    expect(boardNode(ui.harness, "orders-db")).toMatchObject({ x: 660, y: 140 });
    await page.close();
  });

  test("dropping a node into a container moves it and puts it inside, as one undoable step", async () => {
    await open();
    await drag(page, await at(60, 120), await at(480, 200));
    await waitUntil(() => applied().length === 1, "the drop is applied");
    expect(operations()).toEqual([
      {
        op: "batch",
        ops: [
          { op: "move_nodes", positions: [{ id: "user", x: 420, y: 160 }] },
          { op: "set_parent", ids: ["user"], parentId: "vpc" },
        ],
      },
    ]);
    expect(boardNode(ui.harness, "user")).toMatchObject({ x: 420, y: 160, parentId: "vpc" });
    await page.close();
  });

  test("a corner handle resizes the selected node with one resize_node", async () => {
    await open();
    await page.mouse.click(...Object.values(await at(320, 100)) as [number, number]);
    const handle = page.locator('[data-handle="se"]');
    await handle.waitFor();
    const box = (await handle.boundingBox())!;
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await drag(page, from, { x: from.x + 41, y: from.y + 19 });
    await waitUntil(() => applied().length === 1, "the resize is applied");
    expect(operations()).toEqual([{ op: "resize_node", id: "api", x: 240, y: 80, width: 200, height: 100 }]);
    await page.close();
  });

  test("double-clicking a node edits its label in place: Enter saves it, Escape leaves it", async () => {
    await open();
    await page.mouse.dblclick(...Object.values(await at(320, 140)) as [number, number]);
    const editor = page.getByRole("textbox", { name: "Label of api" });
    await editor.waitFor();
    expect(await editor.inputValue()).toBe("API Gateway");
    await editor.fill("Edge gateway");
    await editor.press("Enter");
    await waitUntil(() => applied().length === 1, "the label is applied");
    expect(operations()).toEqual([{ op: "update_node", id: "api", label: "Edge gateway" }]);
    await page.waitForFunction(() => document.querySelector('[data-node-id="api"]')?.textContent?.includes("Edge gateway"));

    await page.mouse.dblclick(...Object.values(await at(60, 120)) as [number, number]);
    const other = page.getByRole("textbox", { name: "Label of user" });
    await other.fill("Nobody");
    await other.press("Escape");
    await other.waitFor({ state: "detached" });
    await page.waitForTimeout(100);
    expect(applied()).toHaveLength(1);
    await page.close();
  });

  test("double-clicking an edge's label edits it", async () => {
    await open();
    await page.locator('.bp-edge-label[data-edge-id="user-api"]').dblclick();
    const editor = page.getByRole("textbox", { name: "Label of edge user-api" });
    await editor.fill("TLS");
    await editor.press("Enter");
    await waitUntil(() => applied().length === 1, "the label is applied");
    expect(operations()).toEqual([{ op: "update_edge", id: "user-api", label: "TLS" }]);
    await page.close();
  });

  test("the Box tool (B) adds a box where clicked, ready to be named", async () => {
    await open();
    await page.keyboard.press("b");
    expect(await page.getByRole("button", { name: "Box", exact: true }).getAttribute("aria-pressed")).toBe("true");
    await page.mouse.click(...Object.values(await at(1000, 480)) as [number, number]);
    const editor = page.getByRole("textbox", { name: "Label of box" });
    await editor.waitFor();
    await page.keyboard.type("Cache");
    await page.keyboard.press("Enter");
    await waitUntil(() => applied().length === 2, "the box is named");
    expect(operations()).toEqual([
      { op: "add_node", id: "box", kind: "box", shape: "rect", label: "Box", x: 920, y: 440 },
      { op: "update_node", id: "box", label: "Cache" },
    ]);
    expect(await page.getByRole("button", { name: "Select", exact: true }).getAttribute("aria-pressed")).toBe("true");
    await page.close();
  });

  test("dragging from a node's connection handle to another node draws an arrow", async () => {
    await open();
    await page.mouse.click(...Object.values(await at(60, 120)) as [number, number]);
    const handle = page.locator('[data-connect-from="user"][data-side="bottom"]');
    await handle.waitFor();
    const box = (await handle.boundingBox())!;
    await drag(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, await at(80, 360));
    await waitUntil(() => applied().length === 1, "the arrow is added");
    expect(operations()).toEqual([{ op: "add_edge", id: "user-to-rect-box", from: "user", to: "rect-box" }]);
    await page.locator('.bp-edge[data-edge-id="user-to-rect-box"]').waitFor();
    await page.close();
  });

  test("Delete removes what is selected, but Backspace and Delete in an input only edit the input", async () => {
    await open();
    await page.mouse.click(...Object.values(await at(100, 480)) as [number, number]);
    await page.getByRole("textbox", { name: "Tags" }).focus();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Delete");
    await page.waitForTimeout(100);
    expect(applied()).toHaveLength(0);
    await page.mouse.click(...Object.values(await at(100, 480)) as [number, number]);
    await page.keyboard.press("Delete");
    await waitUntil(() => applied().length === 1, "the deletion is applied");
    expect(operations()).toEqual([{ op: "delete_nodes", ids: ["caption"] }]);
    await page.close();
  });

  test("a selected edge's bend drags to a new place", async () => {
    await open();
    await page.mouse.click(...Object.values(await at(420, 400)) as [number, number]);
    const bend = page.locator('[data-waypoint="0"]:not([data-insert])');
    await bend.waitFor();
    const box = (await bend.boundingBox())!;
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await drag(page, from, { x: from.x + 22, y: from.y + 38 });
    await waitUntil(() => applied().length === 1, "the bend is moved");
    expect(operations()).toEqual([{ op: "update_edge", id: "decide-stripe", waypoints: [{ x: 460, y: 480 }] }]);
    await page.close();
  });

  test("the Snap button turns snapping off in the board's settings", async () => {
    await open();
    await page.getByRole("button", { name: "Snap" }).click();
    await waitUntil(() => applied().length === 1, "snapping is turned off");
    expect(operations()).toEqual([{ op: "set_meta", snapToGrid: false }]);
    await page.waitForFunction(() => [...document.querySelectorAll(".bp-toolbar button")].find((button) => button.textContent === "Snap")?.getAttribute("aria-pressed") === "false");
    await page.close();
  });

  test("leaves no errors in the page, and the host refused nothing", () => {
    expect(ui.pageErrors).toEqual([]);
    expect(ui.harness.applied.filter(({ error }) => error !== undefined)).toEqual([]);
  });
});
