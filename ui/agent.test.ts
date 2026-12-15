import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BROWSER, edgeOn, nodeOn, screenOf, startUiSession, waitUntil, type UiSession } from "./helpers.ts";

describe(`the agent's changes, tasks and problems (${BROWSER})`, () => {
  let ui: UiSession;

  beforeAll(async () => {
    ui = await startUiSession();
  });

  afterAll(async () => {
    await ui.close();
  });

  test("what the agent just drew or moved is highlighted until the user works on the board", async () => {
    const page = await ui.openBoard();
    expect(await page.locator(".deco-touched").count()).toBe(0);
    ui.harness.applyAsAgent({
      op: "batch",
      ops: [
        { op: "add_node", id: "dlq", kind: "box", shape: "cylinder", label: "Dead letters", x: 560, y: 460 },
        { op: "add_edge", id: "api-dlq", from: "api", to: "dlq", label: "failed" },
        { op: "move_nodes", ids: ["stripe"], dx: 20, dy: 0 },
      ],
    });
    await nodeOn(page, "dlq").and(page.locator(".deco-touched")).waitFor();
    expect(await edgeOn(page, "api-dlq").getAttribute("class")).toContain("deco-touched");
    expect(await nodeOn(page, "stripe").getAttribute("class")).toContain("deco-touched");
    expect(await nodeOn(page, "api").getAttribute("class")).not.toContain("deco-touched");

    const empty = await screenOf(page, { x: 1000, y: 520 });
    await page.mouse.click(empty.x, empty.y);
    await page.waitForFunction(() => document.querySelectorAll(".deco-touched").length === 0);
    await page.close();
  });

  test("an agent's change the user undoes loses its highlight; the user's own changes get none", async () => {
    const page = await ui.openBoard();
    ui.harness.applyAsAgent({ op: "update_node", id: "api", label: "Gateway" });
    await nodeOn(page, "api").and(page.locator(".deco-touched")).waitFor();
    ui.harness.undo();
    await page.waitForFunction(() => document.querySelectorAll(".deco-touched").length === 0);
    const before = ui.harness.applied.length;
    await page.getByRole("textbox", { name: "Board title" }).fill("Checkout v2");
    await page.getByRole("textbox", { name: "Board title" }).press("Enter");
    await waitUntil(() => ui.harness.applied.length === before + 1, "the title is applied");
    expect(ui.harness.applied.at(-1)!.operation).toEqual({ op: "set_meta", title: "Checkout v2" });
    await page.waitForTimeout(100);
    expect(await page.locator(".deco-touched").count()).toBe(0);
    await page.close();
  });

  test("Export to Excalidraw runs the task and shows what it wrote; Import brings the drawing back in", async () => {
    const page = await ui.openBoard();
    await page.getByRole("button", { name: "Export to Excalidraw" }).click();
    const done = page.locator('[data-task-state="done"]');
    await done.waitFor();
    expect(await done.textContent()).toContain("Wrote checkout.excalidraw next to the board");
    expect(ui.harness.runs).toEqual(["export_excalidraw"]);
    expect(existsSync(join(ui.harness.folder, "docs/checkout.excalidraw"))).toBe(true);

    const before = ui.harness.applied.length;
    await page.getByRole("button", { name: "Import…" }).click();
    const dialog = page.getByRole("dialog", { name: "Import an Excalidraw drawing" });
    await dialog.locator('[data-file="docs/checkout.excalidraw"]').waitFor();
    await dialog.locator('[data-file="docs/checkout.excalidraw"]').click();
    await waitUntil(() => ui.harness.applied.length === before + 1, "the drawing is imported");
    const imported = ui.harness.applied.at(-1)!;
    expect(imported.error).toBeUndefined();
    expect(imported.operation).toEqual({ op: "import_excalidraw", excalidraw: readFileSync(join(ui.harness.folder, "docs/checkout.excalidraw"), "utf8"), mode: "add" });
    await page.close();
  });

  test("a board whose file is gone shows why, and can't be edited until it is back", async () => {
    const page = await ui.openBoard();
    ui.harness.setFileProblem("gone");
    const alert = page.getByRole("alert");
    await alert.waitFor();
    expect(await alert.textContent()).toContain("The board's file was deleted or moved.");
    expect(await page.getByRole("button", { name: "Box", exact: true }).count()).toBe(0);
    expect(await page.locator(".bp-canvas").getAttribute("data-read-only")).toBe("true");
    const before = ui.harness.applied.length;
    const api = await screenOf(page, { x: 320, y: 100 });
    await page.mouse.dblclick(api.x, api.y);
    await page.keyboard.press("Delete");
    await page.waitForTimeout(150);
    expect(await page.locator(".bp-inline-editor").count()).toBe(0);
    expect(ui.harness.applied.length).toBe(before);

    ui.harness.setFileProblem(null);
    await alert.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Box", exact: true }).waitFor();
    await page.close();
  });

  test("leaves no errors in the page, and the host refused nothing", () => {
    expect(ui.pageErrors).toEqual([]);
    expect(ui.harness.applied.filter(({ error }) => error !== undefined)).toEqual([]);
  });
});
