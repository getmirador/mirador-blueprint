import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { BROWSER, startUiSession, waitUntil, type UiSession } from "./helpers.ts";

describe(`switching boards (${BROWSER})`, () => {
  let ui: UiSession;

  beforeAll(async () => {
    ui = await startUiSession();
  });

  afterAll(async () => {
    await ui.close();
  });

  test("Boards lists the recent boards, newest first, and the workspace's other boards; picking one opens it", async () => {
    ui.harness.load("team.board.json");
    const page = await ui.openBoard("docs/arch.board.json");
    await page.getByRole("button", { name: "Boards ▾" }).click();
    const menu = page.getByRole("menu", { name: "Boards" });
    const boards = await menu.locator("[data-board]").evaluateAll((items) => items.map((item) => [item.getAttribute("data-board"), (item as HTMLButtonElement).disabled]));
    expect(boards).toEqual([
      ["docs/arch.board.json", true],
      ["team.board.json", false],
      ["docs/old/legacy.board.json", false],
    ]);
    expect(await menu.locator('[data-board="docs/arch.board.json"] .mark').textContent()).toBe("open");

    await menu.locator('[data-board="docs/old/legacy.board.json"]').click();
    await waitUntil(() => ui.harness.opens.at(-1) === "docs/old/legacy.board.json", "the board is opened");
    await page.waitForFunction(() => (document.querySelector('[aria-label="Board title"]') as HTMLInputElement | null)?.value === "Legacy");
    expect(await page.locator(".bp-file").first().textContent()).toBe("docs/old/legacy.board.json");
    await page.close();
  });

  test("while a task runs, boards can't be switched, the banner shows its progress, and Stop stops it", async () => {
    const page = await ui.openBoard("docs/arch.board.json");
    ui.harness.startTask("slow_check");
    const banner = page.locator('[data-task-state="running"]');
    await banner.waitFor();
    expect(await banner.textContent()).toContain("Check the board slowly — Looking at the edges");
    await page.getByRole("button", { name: "Boards ▾" }).click();
    expect(await page.locator('[data-board="team.board.json"]').isDisabled()).toBe(true);
    await page.keyboard.press("Escape");

    await banner.getByRole("button", { name: "Stop" }).click();
    await waitUntil(() => ui.harness.stops === 1, "the task is stopped");
    await page.locator('[data-task-state="stopped"]').waitFor();
    await page.close();
  });

  test("leaves no errors in the page", () => {
    expect(ui.pageErrors).toEqual([]);
  });
});
