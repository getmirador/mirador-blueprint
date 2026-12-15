import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { parseBoard, serializeBoard } from "../core/document.ts";
import { emptyBoard } from "../core/model.ts";
import { applyOperation } from "../core/ops.ts";
import type { RoomSimulation } from "../harness/room.ts";
import { BROWSER, drag, nodeOn, screenOf, startUiSession, viewportOf, waitUntil, type UiSession } from "./helpers.ts";

const ARCH = "docs/arch.board.json";

describe(`the room tab (${BROWSER})`, () => {
  let ui: UiSession;
  let room: RoomSimulation;
  const made: string[] = [];

  beforeAll(async () => {
    ui = await startUiSession();
    room = ui.harness.room;
  });

  afterAll(async () => {
    await ui.close();
  });

  beforeEach(() => {
    for (const file of [ARCH, "team.board.json", "docs/old/legacy.board.json", "src/app.ts"]) ui.fixtures.restore(file);
    for (const file of made.splice(0)) rmSync(join(ui.fixtures.folder, file), { force: true });
    room.reset();
  });

  const onDisk = (file = ARCH) => parseBoard(readFileSync(join(ui.fixtures.folder, file), "utf8"));
  const nodeOnDisk = (id: string, file = ARCH) => onDisk(file).nodes.find((node) => node.id === id);
  const at = (page: Page, x: number, y: number) => screenOf(page, { x, y });
  const click = async (page: Page, x: number, y: number, { shift = false } = {}) => {
    const point = await at(page, x, y);
    if (shift) await page.keyboard.down("Shift");
    await page.mouse.click(point.x, point.y);
    if (shift) await page.keyboard.up("Shift");
  };
  /** The board's file as the room tab writes it: canonical, as the fixture's hand-written file isn't. */
  const canonical = () => serializeBoard(onDisk());
  const enabled = (page: Page, label: string) => page.waitForFunction((name) => (document.querySelector(`[aria-label="${name}"]`) as HTMLButtonElement | null)?.disabled === false, label);
  const disabled = (page: Page, label: string) => page.waitForFunction((name) => (document.querySelector(`[aria-label="${name}"]`) as HTMLButtonElement | null)?.disabled === true, label);
  const editorSends = () => room.sends.filter(({ readOnly }) => !readOnly);
  const memberSends = () => room.sends.filter(({ readOnly }) => readOnly);

  test("the owner sees the room's board with its file cards' lines, and drags, adds and relabels onto the workspace's file", async () => {
    const page = await ui.openRoom();
    expect(await page.locator(".bp-room").getAttribute("data-read-only")).toBe("false");
    expect(await page.locator(".bp-room-name").textContent()).toBe("Design review");
    expect(await page.getByRole("textbox", { name: "Board title" }).inputValue()).toBe("Checkout");
    expect(await page.locator(".bp-file").first().textContent()).toBe(ARCH);
    const snippet = nodeOn(page, "handler").locator(".snippet");
    await snippet.waitFor();
    expect(await snippet.getAttribute("data-first-line")).toBe("3");
    expect(await snippet.textContent()).toContain("export async function handleCheckout");
    expect(await page.getByRole("button", { name: "Export to Excalidraw" }).count()).toBe(0);
    expect(await page.getByRole("button", { name: "Import…" }).count()).toBe(0);

    await drag(page, await at(page, 320, 100), await at(page, 363, 117));
    await waitUntil(() => nodeOnDisk("api")?.x === 280, "the move is written");
    expect(nodeOnDisk("api")).toMatchObject({ x: 280, y: 100, parentId: "vpc" });
    expect(editorSends().at(-1)).toEqual({ action: { type: "apply", file: ARCH, operation: { op: "move_nodes", positions: [{ id: "api", x: 280, y: 100 }] } }, readOnly: false });

    await page.keyboard.press("s");
    await click(page, 700, 440);
    await waitUntil(() => onDisk().nodes.filter(({ kind }) => kind === "sticky").length === 2, "the sticky is written");
    await page.locator(".bp-inline-editor").waitFor();
    await page.keyboard.press("Escape");

    await click(page, 600, 120);
    const label = page.getByRole("textbox", { name: "Label" });
    await label.waitFor();
    await label.fill("Orders v2");
    await label.press("Enter");
    await waitUntil(() => nodeOnDisk("orders-db")?.label === "Orders v2", "the label is written");
    await page.waitForFunction(() => document.querySelector('[data-node-id="orders-db"]')?.textContent?.includes("Orders v2"));
    expect(editorSends().every(({ error }) => error === undefined)).toBe(true);
    await page.close();
  });

  test("Undo and Redo, by button and by ⌘Z and ⇧⌘Z, give back the file's exact bytes", async () => {
    const original = canonical();
    const page = await ui.openRoom();
    await disabled(page, "Undo");
    await page.getByRole("textbox", { name: "Board title" }).fill("Checkout v2");
    await page.getByRole("textbox", { name: "Board title" }).press("Enter");
    await waitUntil(() => onDisk().title === "Checkout v2", "the title is written");
    const edited = readFileSync(join(ui.fixtures.folder, ARCH), "utf8");
    await enabled(page, "Undo");
    await page.getByRole("button", { name: "Undo" }).click();
    await waitUntil(() => readFileSync(join(ui.fixtures.folder, ARCH), "utf8") === original, "the undo is written");
    await page.waitForFunction(() => (document.querySelector('[aria-label="Board title"]') as HTMLInputElement).value === "Checkout");
    await enabled(page, "Redo");
    await page.getByRole("button", { name: "Redo" }).click();
    await waitUntil(() => readFileSync(join(ui.fixtures.folder, ARCH), "utf8") === edited, "the redo is written");

    await enabled(page, "Undo");
    await page.locator(".bp-canvas").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("ControlOrMeta+z");
    await waitUntil(() => readFileSync(join(ui.fixtures.folder, ARCH), "utf8") === original, "⌘Z undoes");
    await enabled(page, "Redo");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await waitUntil(() => readFileSync(join(ui.fixtures.folder, ARCH), "utf8") === edited, "⇧⌘Z redoes");
    expect(editorSends().map(({ action }) => (action as { type: string }).type)).toEqual(["apply", "undo", "redo", "undo", "redo"]);
    await page.close();
  });

  test("a member sees the same board and lines read-only: pans, zooms, selects and inspects, and never sends", async () => {
    const original = readFileSync(join(ui.fixtures.folder, ARCH), "utf8");
    const page = await ui.openRoom({ readOnly: true });
    expect(await page.locator(".bp-room").getAttribute("data-read-only")).toBe("true");
    expect(await page.getByRole("status").filter({ hasText: "Read-only" }).count()).toBe(1);
    for (const name of ["+ New board", "Refresh", "Undo", "Redo", "Post to room", "Box", "Sticky note", "Arrow", "Auto layout ▾", "Snap"]) expect(await page.getByRole("button", { name, exact: true }).count()).toBe(0);
    expect(await page.getByRole("button", { name: "Select", exact: true }).count()).toBe(1);
    expect(await page.getByRole("button", { name: "Hand", exact: true }).count()).toBe(1);
    expect(await page.getByRole("textbox", { name: "Board title" }).isDisabled()).toBe(true);
    await nodeOn(page, "handler").locator(".snippet").waitFor();
    expect(await nodeOn(page, "handler").locator(".snippet").textContent()).toContain("export async function handleCheckout");

    await click(page, 320, 100);
    const label = page.getByRole("textbox", { name: "Label" });
    await label.waitFor();
    expect(await label.inputValue()).toBe("API Gateway");
    expect(await label.isDisabled()).toBe(true);
    await click(page, 600, 120, { shift: true });
    await page.waitForFunction(() => document.querySelectorAll(".bp-selection").length === 2);

    const before = await viewportOf(page);
    await page.keyboard.press("=");
    await page.waitForFunction((zoom) => (document.querySelector(".bp-world") as SVGGElement).transform.baseVal.consolidate()!.matrix.a !== zoom, before.zoom);
    const box = (await page.locator(".bp-canvas").boundingBox())!;
    await page.mouse.move(box.x + 300, box.y + 200);
    const zoomed = await viewportOf(page);
    await page.mouse.wheel(40, 120);
    await page.waitForFunction((y) => {
      const matrix = (document.querySelector(".bp-world") as SVGGElement).transform.baseVal.consolidate()!.matrix;
      return -matrix.f / matrix.a !== y;
    }, zoomed.y);

    await drag(page, await at(page, 320, 100), await at(page, 420, 160));
    await page.keyboard.press("Delete");
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("b");
    expect(await page.getByRole("button", { name: "Select", exact: true }).getAttribute("aria-pressed")).toBe("true");
    await page.getByRole("button", { name: "Boards ▾" }).click();
    const menu = page.getByRole("menu", { name: "Boards" });
    expect(await menu.textContent()).toContain("Only the room's owner and approvers switch the room's board.");
    expect(await menu.locator("[data-board]").evaluateAll((items) => items.map((item) => (item as HTMLButtonElement).disabled))).toEqual([true, true, true]);
    await page.waitForTimeout(300);
    expect(room.sends).toEqual([]);
    expect(readFileSync(join(ui.fixtures.folder, ARCH), "utf8")).toBe(original);
    await page.close();
  });

  test("an agent's edit on disk shows live to the owner and to members, highlighted until they work on the board", async () => {
    const owner = await ui.openRoom();
    const member = await ui.openRoom({ readOnly: true });
    ui.fixtures.write(ARCH, serializeBoard(applyOperation(onDisk(), { op: "update_node", id: "orders-db", label: "Orders (sharded)" }).document));
    for (const page of [owner, member]) {
      await nodeOn(page, "orders-db").and(page.locator(".deco-touched")).waitFor();
      expect(await nodeOn(page, "orders-db").textContent()).toContain("Orders (sharded)");
      expect(await page.getByRole("status").filter({ hasText: "Changed outside this tab: 1 changed" }).count()).toBe(1);
    }
    await click(member, 1000, 520);
    await member.waitForFunction(() => document.querySelectorAll(".deco-touched").length === 0);
    expect(memberSends()).toEqual([]);
    await owner.close();
    await member.close();
  });

  test("the owner switches the room's board and creates one; members follow along", async () => {
    const owner = await ui.openRoom();
    const member = await ui.openRoom({ readOnly: true });
    await owner.getByRole("button", { name: "Boards ▾" }).click();
    const menu = owner.getByRole("menu", { name: "Boards" });
    expect(await menu.locator("[data-board]").evaluateAll((items) => items.map((item) => [item.getAttribute("data-board"), (item as HTMLButtonElement).disabled]))).toEqual([
      [ARCH, true],
      ["docs/old/legacy.board.json", false],
      ["team.board.json", false],
    ]);
    await menu.locator('[data-board="team.board.json"]').click();
    for (const page of [owner, member]) await page.waitForFunction(() => (document.querySelector('[aria-label="Board title"]') as HTMLInputElement | null)?.value === "Team");
    expect(room.storage.get("boardFile")).toBe("team.board.json");

    await owner.getByRole("button", { name: "+ New board" }).click();
    const dialog = owner.getByRole("dialog", { name: "Create a board" });
    await dialog.getByRole("textbox", { name: "New board's file" }).fill("team");
    await dialog.getByRole("button", { name: "Create" }).click();
    expect(await dialog.getByRole("alert").textContent()).toBe("team.board.json is already there: pick it from the boards, or name another.");
    await dialog.getByRole("textbox", { name: "New board's file" }).fill("../outside");
    await dialog.getByRole("button", { name: "Create" }).click();
    await owner.waitForFunction(() => document.querySelector('[role="dialog"] [role="alert"]')?.textContent?.includes("leads out of the room's workspace"));
    made.push("architecture.board.json");
    await dialog.getByRole("textbox", { name: "New board's file" }).fill("architecture");
    await dialog.getByRole("button", { name: "Create" }).click();
    for (const page of [owner, member]) await page.waitForFunction(() => document.querySelector(".bp-file")?.textContent === "architecture.board.json");
    expect(readFileSync(join(ui.fixtures.folder, "architecture.board.json"), "utf8")).toBe(serializeBoard(emptyBoard("Architecture")));
    expect(await owner.getByRole("dialog", { name: "Create a board" }).count()).toBe(0);
    expect(memberSends()).toEqual([]);
    await owner.close();
    await member.close();
  });

  test("a board that went missing says so; the owner can create another, a member can't", async () => {
    room.storage.set("boardFile", "docs/gone.board.json");
    const owner = await ui.openRoom({ waitFor: ".bp-banner.problem" });
    expect(await owner.getByRole("alert").first().textContent()).toBe("docs/gone.board.json isn't in the workspace any more: pick another board, or create one.");
    expect(await owner.getByRole("textbox", { name: "New board's file" }).count()).toBe(1);
    const member = await ui.openRoom({ readOnly: true, waitFor: ".bp-banner.problem" });
    expect(await member.getByRole("textbox", { name: "New board's file" }).count()).toBe(0);
    made.push("fresh.board.json");
    await owner.getByRole("textbox", { name: "New board's file" }).fill("fresh");
    await owner.getByRole("button", { name: "Create" }).click();
    await member.waitForFunction(() => document.querySelector(".bp-file")?.textContent === "fresh.board.json");
    expect(existsSync(join(ui.fixtures.folder, "fresh.board.json"))).toBe(true);
    await owner.close();
    await member.close();
  });

  test("Post to room tags the chosen agents about the selection; the answer's link jumps to it, for members too", async () => {
    const owner = await ui.openRoom();
    await click(owner, 320, 100);
    await click(owner, 600, 120, { shift: true });
    await owner.waitForFunction(() => document.querySelectorAll(".bp-selection").length === 2);
    await owner.getByRole("button", { name: "Post to room" }).click();
    const dialog = owner.getByRole("dialog", { name: "Post to the room" });
    expect(await dialog.locator(".bp-chip").allTextContents()).toEqual(["@Claude", "@Codex (Ana) (away)"]);
    expect(await dialog.locator(".bp-pill").textContent()).toBe("About 2 selected items");
    await dialog.getByRole("button", { name: "@Claude" }).click();
    expect(await dialog.getByRole("button", { name: "@Claude" }).getAttribute("aria-pressed")).toBe("true");
    await dialog.getByRole("textbox", { name: "Message to the room" }).fill("Can the orders DB take Black Friday?");
    await dialog.getByRole("button", { name: "Post", exact: true }).click();
    await waitUntil(() => room.posted.length === 1, "the post reaches the room");
    const [posted] = room.posted;
    expect(posted!.tags).toEqual(["claude-host"]);
    expect(posted!.text).toStartWith("Can the orders DB take Black Friday?\n\nBoard: docs/arch.board.json (“Checkout”)\nSelected on the board: 2 nodes.\n- api ");
    expect(posted!.text).toContain("- orders-db ");
    expect(posted!.text).toContain('app_open({ app: "blueprint", file: "docs/arch.board.json" })');
    await dialog.waitFor({ state: "detached" });
    await owner.waitForFunction(() => document.querySelector("[data-standing]")?.getAttribute("data-standing") === "waiting for 1 of 1");

    const member = await ui.openRoom({ readOnly: true });
    const answerId = room.answer(posted!.id, "claude-host");
    for (const page of [owner, member]) await page.waitForFunction(() => document.querySelector("[data-standing]")?.getAttribute("data-standing") === "1 of 1 answered");

    await owner.getByRole("button", { name: /^Posts/ }).click();
    const posts = owner.getByRole("dialog", { name: "Posts to the room" });
    expect(await posts.locator(".said").textContent()).toBe("“Can the orders DB take Black Friday?”");
    expect(await posts.locator(".bp-note").first().textContent()).toBe("To @Claude · docs/arch.board.json · 2 selected items");
    await posts.getByRole("button", { name: "Claude: answered" }).click();
    await waitUntil(() => room.opened.length === 1, "the owner jumps to the answer");

    await member.getByRole("button", { name: /^Posts/ }).click();
    await member.getByRole("dialog", { name: "Posts to the room" }).getByRole("button", { name: "Show post" }).click();
    await waitUntil(() => room.opened.length === 2, "the member jumps to the post");
    expect(room.opened).toEqual([answerId, posted!.id]);
    expect(memberSends()).toEqual([]);
    await owner.close();
    await member.close();
  });

  test("a post with no words can't be sent, and one that tags an agent who left says so", async () => {
    const owner = await ui.openRoom();
    await owner.getByRole("button", { name: "Post to room" }).click();
    const dialog = owner.getByRole("dialog", { name: "Post to the room" });
    expect(await dialog.getByRole("button", { name: "Post", exact: true }).isDisabled()).toBe(true);
    await dialog.getByRole("button", { name: "@Codex (Ana) (away)" }).click();
    room.agents = room.agents.filter(({ id }) => id !== "codex-ana");
    await dialog.getByRole("textbox", { name: "Message to the room" }).fill("Look at this");
    await dialog.getByRole("button", { name: "Post", exact: true }).click();
    expect(await dialog.getByRole("alert").textContent()).toBe("codex-ana isn't in this room any more: pick the agents to tag again.");
    expect(room.posted).toEqual([]);
    await owner.close();
  });

  for (const theme of ["light", "dark"] as const) {
    test(`the owner's and a member's tab draw in the ${theme} theme`, async () => {
      for (const readOnly of [false, true]) {
        const page = await ui.openRoom({ theme, readOnly });
        await nodeOn(page, "handler").locator(".snippet").waitFor();
        expect(await page.locator(".bp-canvas").evaluate((canvas) => getComputedStyle(canvas).backgroundColor)).toBe(theme === "light" ? "rgb(255, 255, 255)" : "rgb(18, 19, 23)");
        expect(await nodeOn(page, "rect-box").locator(".shape").evaluate((shape) => getComputedStyle(shape).fill)).toBe(theme === "light" ? "rgb(255, 255, 255)" : "rgb(21, 22, 26)");
        await page.close();
      }
    });
  }

  test("leaves no errors in the page", () => {
    expect(ui.pageErrors).toEqual([]);
  });
});
