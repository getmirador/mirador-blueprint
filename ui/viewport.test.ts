import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Page } from "playwright";
import { parseViews } from "../core/viewport.ts";
import { BROWSER, drag, startUiSession, userOperations, viewportOf, waitUntil, type UiSession } from "./helpers.ts";

/** The board point under a point of the canvas. */
const boardPointUnder = (view: { x: number; y: number; zoom: number }, at: { x: number; y: number }) => ({ x: view.x + at.x / view.zoom, y: view.y + at.y / view.zoom });

function expectNear(actual: { x: number; y: number }, expected: { x: number; y: number }, tolerance = 1.5) {
  expect(Math.abs(actual.x - expected.x)).toBeLessThan(tolerance);
  expect(Math.abs(actual.y - expected.y)).toBeLessThan(tolerance);
}

const zoomLabel = (page: Page) => page.getByRole("button", { name: "Zoom to 100%" });

async function canvasBox(page: Page) {
  return (await page.locator(".bp-canvas").boundingBox())!;
}

describe(`panning and zooming (${BROWSER})`, () => {
  let ui: UiSession;

  beforeAll(async () => {
    ui = await startUiSession();
  });

  afterAll(async () => {
    await ui.close();
  });

  test("⌘- and Ctrl-scroll zoom around the cursor", async () => {
    const page = await ui.openBoard();
    const box = await canvasBox(page);
    const pointer = { x: 300, y: 200 };
    const before = await viewportOf(page);
    await page.mouse.move(box.x + pointer.x, box.y + pointer.y);
    for (const modifier of ["Meta", "Control"]) {
      await page.keyboard.down(modifier);
      await page.mouse.wheel(0, -100);
      await page.keyboard.up(modifier);
    }
    await page.waitForFunction(() => document.querySelector(".bp-zoom .percent")?.textContent !== "100%");
    const after = await viewportOf(page);
    expect(after.zoom).toBeGreaterThan(1.5);
    expectNear(boardPointUnder(after, pointer), boardPointUnder(before, pointer));
    await page.close();
  });

  test("plain scrolling pans and leaves the zoom alone", async () => {
    const page = await ui.openBoard();
    const box = await canvasBox(page);
    const before = await viewportOf(page);
    await page.mouse.move(box.x + 300, box.y + 200);
    await page.mouse.wheel(40, 120);
    await page.waitForFunction((y) => {
      const matrix = (document.querySelector(".bp-world") as SVGGElement).transform.baseVal.consolidate()!.matrix;
      return -matrix.f / matrix.a !== y;
    }, before.y);
    const after = await viewportOf(page);
    expect(after.zoom).toBe(before.zoom);
    expectNear({ x: after.x - before.x, y: after.y - before.y }, { x: 40, y: 120 });
    await page.close();
  });

  test("Space-drag, a middle-button drag and the Hand tool pan; a plain drag on empty canvas doesn't", async () => {
    const page = await ui.openBoard();
    const box = await canvasBox(page);
    const empty = { x: box.x + 640, y: box.y + 620 };
    let before = await viewportOf(page);

    await drag(page, empty, { x: empty.x - 100, y: empty.y - 50 });
    expectNear(await viewportOf(page), before);

    await page.keyboard.down("Space");
    await drag(page, empty, { x: empty.x - 100, y: empty.y - 50 });
    await page.keyboard.up("Space");
    let after = await viewportOf(page);
    expectNear({ x: after.x - before.x, y: after.y - before.y }, { x: 100, y: 50 });

    before = after;
    await page.mouse.move(empty.x, empty.y);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(empty.x + 60, empty.y + 30, { steps: 5 });
    await page.mouse.up({ button: "middle" });
    after = await viewportOf(page);
    expectNear({ x: after.x - before.x, y: after.y - before.y }, { x: -60, y: -30 });

    before = after;
    await page.getByRole("button", { name: "Hand" }).click();
    await drag(page, empty, { x: empty.x + 20, y: empty.y + 40 });
    after = await viewportOf(page);
    expectNear({ x: after.x - before.x, y: after.y - before.y }, { x: -20, y: -40 });
    await page.close();
  });

  test("the zoom buttons step in and out, the percentage goes back to 100%, and Fit shows every node", async () => {
    const page = await ui.openBoard();
    await page.getByRole("button", { name: "Zoom in" }).click();
    expect(await zoomLabel(page).textContent()).toBe("125%");
    await page.getByRole("button", { name: "Zoom out" }).click();
    await page.getByRole("button", { name: "Zoom out" }).click();
    expect(await zoomLabel(page).textContent()).toBe("80%");
    await zoomLabel(page).click();
    expect(await zoomLabel(page).textContent()).toBe("100%");

    for (let step = 0; step < 4; step++) await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Fit" }).click();
    const box = await canvasBox(page);
    const nodes = await page.locator(".bp-canvas [data-node-id]").evaluateAll((groups) => groups.map((group) => group.getBoundingClientRect().toJSON() as DOMRect));
    for (const node of nodes) {
      expect(node.left).toBeGreaterThanOrEqual(box.x - 1);
      expect(node.right).toBeLessThanOrEqual(box.x + box.width + 1);
      expect(node.top).toBeGreaterThanOrEqual(box.y - 1);
      expect(node.bottom).toBeLessThanOrEqual(box.y + box.height + 1);
    }
    await page.close();
  });

  test("the view is kept per board in the app's storage, never in the board, and comes back when the board opens again", async () => {
    ui.harness.storage.clear();
    const page = await ui.openBoard();
    const box = await canvasBox(page);
    await page.mouse.move(box.x + 400, box.y + 300);
    await page.mouse.wheel(0, 200);
    await page.getByRole("button", { name: "Zoom in" }).click();
    const shown = await viewportOf(page);
    await waitUntil(() => parseViews(ui.harness.storage.get("blueprint:views") ?? null).some(([file, view]) => file === "docs/arch.board.json" && Math.abs(view.zoom - shown.zoom) < 0.001), "the view is stored");
    expect(userOperations(ui.harness)).toEqual([]);
    expect(ui.harness.state().document.viewport).toBeUndefined();
    await page.close();

    const again = await ui.openBoard("docs/arch.board.json", { keepStoredView: true });
    expectNear(await viewportOf(again), shown, 0.2);
    await again.close();
  });

  test("leaves no errors in the page", () => {
    expect(ui.pageErrors).toEqual([]);
  });
});
