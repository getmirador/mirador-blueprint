import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { APP_TS } from "../harness/fixtures.ts";
import { BROWSER, nodeOn, screenOf, startUiSession, waitUntil, type UiSession } from "./helpers.ts";

describe(`file cards (${BROWSER})`, () => {
  let ui: UiSession;

  beforeAll(async () => {
    ui = await startUiSession();
  });

  afterAll(async () => {
    await ui.close();
  });

  test("a card on a nested board reads its file up from the board's folder, and shows the lines it names", async () => {
    ui.harness.reads.length = 0;
    const page = await ui.openBoard("docs/arch.board.json");
    const snippet = nodeOn(page, "handler").locator(".snippet");
    await snippet.waitFor();
    expect(ui.harness.reads).toEqual(["../src/app.ts"]);
    const lines = await snippet.locator(".code").allTextContents();
    expect(lines[0]).toStartWith("export async function handleCheckout(");
    expect(lines[0]).toEndWith("…");
    expect(lines).toHaveLength(5);
    expect(await snippet.locator(".gutter").allTextContents()).toEqual(["3", "4", "5", "6", "7"]);
    expect(await nodeOn(page, "handler").textContent()).toContain("src/app.ts · handleCheckout");
    expect(await snippet.locator(".tok-keyword").first().textContent()).toBe("export");
    await page.close();
  });

  test("the card shows the file as it is now when the workspace's files change", async () => {
    const page = await ui.openBoard("docs/arch.board.json");
    await nodeOn(page, "handler").locator(".snippet").waitFor();
    ui.fixtures.write("src/app.ts", APP_TS.replace("handleCheckout(request", "placeOrder(request"));
    ui.harness.filesChanged();
    await page.waitForFunction(() => document.querySelector('[data-node-id="handler"] .snippet')?.textContent?.includes("placeOrder"));
    ui.fixtures.restore("src/app.ts");
    await page.close();
  });

  test("a card whose file isn't there says so", async () => {
    const page = await ui.openBoard("docs/arch.board.json");
    await nodeOn(page, "handler").locator(".snippet").waitFor();
    ui.harness.applyAsAgent({ op: "update_node", id: "handler", filePath: "src/missing.ts" });
    await nodeOn(page, "handler").locator(".status.missing").waitFor();
    expect(await nodeOn(page, "handler").locator(".status.missing").textContent()).toContain("Can't read src/missing.ts");
    await page.close();
  });

  test("a board at the workspace's root reads workspace paths as they are", async () => {
    ui.harness.reads.length = 0;
    const page = await ui.openBoard("team.board.json");
    ui.harness.applyAsAgent({ op: "add_node", kind: "file", id: "app", filePath: "src/app.ts", label: "App", x: 0, y: 200 });
    await nodeOn(page, "app").locator(".snippet").waitFor();
    expect(ui.harness.reads).toEqual(["src/app.ts"]);
    await page.close();
  });

  test("the File tool (F) picks a workspace file for a new card, and the inspector picks another", async () => {
    const page = await ui.openBoard("docs/arch.board.json");
    const start = ui.harness.applied.length;
    await page.keyboard.press("f");
    const point = await screenOf(page, { x: 1000, y: 480 });
    await page.mouse.click(point.x, point.y);
    const picker = page.getByRole("dialog", { name: "Pick a file for the card" });
    await picker.getByRole("textbox", { name: "Search files" }).fill("util");
    await picker.getByRole("option").first().waitFor();
    expect(await picker.getByRole("option").allTextContents()).toEqual(["util.tssrc"]);
    await picker.getByRole("option").click();
    await waitUntil(() => ui.harness.applied.length === start + 1, "the card is added");
    expect(ui.harness.applied.at(-1)).toEqual({ author: "you", operation: { op: "add_node", id: "util-ts", kind: "file", filePath: "src/util.ts", label: "util.ts", x: 880, y: 440 } });
    await nodeOn(page, "util-ts").locator(".snippet").waitFor();

    await page.getByRole("button", { name: "Pick…" }).click();
    const again = page.getByRole("dialog", { name: "Pick the card's file" });
    await again.getByRole("textbox", { name: "Search files" }).fill("app.ts");
    await again.getByRole("textbox", { name: "Search files" }).press("Enter");
    await waitUntil(() => ui.harness.applied.length === start + 2, "the card's file is changed");
    expect(ui.harness.applied.at(-1)!.operation).toEqual({ op: "update_node", id: "util-ts", filePath: "src/app.ts" });
    await page.close();
  });

  test("leaves no errors in the page, and the host refused nothing", () => {
    expect(ui.pageErrors).toEqual([]);
    expect(ui.harness.applied.filter(({ error }) => error !== undefined)).toEqual([]);
  });
});
