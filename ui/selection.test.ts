import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Page } from "playwright";
import { selectionSummary } from "../core/selection.ts";
import { BROWSER, drag, screenOf, startUiSession, waitUntil, type UiSession } from "./helpers.ts";

describe(`selecting and asking the agent (${BROWSER})`, () => {
  let ui: UiSession;
  let page: Page;
  let start = 0;

  const operations = () => ui.harness.applied.slice(start).filter(({ author }) => author === "you").map(({ operation }) => operation);
  const lastSelection = () => ui.harness.selections.at(-1);
  const summaryOf = (...ids: string[]) => selectionSummary(ui.harness.state().document, ids);
  const at = (x: number, y: number) => screenOf(page, { x, y });
  const click = async (x: number, y: number, modifiers: "Shift"[] = []) => {
    const point = await at(x, y);
    for (const key of modifiers) await page.keyboard.down(key);
    await page.mouse.click(point.x, point.y);
    for (const key of modifiers) await page.keyboard.up(key);
  };
  const untilSelection = (expected: string | null) => waitUntil(() => lastSelection() === expected, `the selection is ${JSON.stringify(expected)}`);

  beforeAll(async () => {
    ui = await startUiSession();
  });

  afterAll(async () => {
    await ui.close();
  });

  async function open() {
    page = await ui.openBoard();
    start = ui.harness.applied.length;
    await untilSelection(null);
  }

  test("a click, a Shift-click and a click on empty canvas tell Mirador exactly what is selected, once each", async () => {
    await open();
    const before = ui.harness.selections.length;
    await click(320, 100);
    await untilSelection("Selected on the board: 1 node.\n- api rounded box “API Gateway” @(240,80) 160×80; #edge, body “Rate limits per key” (in vpc)");
    await click(320, 100);
    await click(640, 120, ["Shift"]);
    await untilSelection(summaryOf("api", "orders-db"));
    await click(600, 520);
    await untilSelection(null);
    expect(ui.harness.selections.length - before).toBe(3);
    await page.close();
  });

  test("a marquee over empty canvas selects the nodes wholly inside it", async () => {
    await open();
    await drag(page, await at(-40, 290), await at(340, 520));
    await untilSelection(summaryOf("rect-box", "caption"));
    expect(await page.locator(".bp-selection").count()).toBe(2);
    await page.close();
  });

  test("a click on an edge selects it, with its ends", async () => {
    await open();
    await click(140, 120);
    await untilSelection("Selected on the board: 1 edge.\n- user-api: user → api “HTTPS” [orthogonal]");
    await page.close();
  });

  test("Ask agent sends the question after telling Mirador the selection, which Mirador quotes above it", async () => {
    await open();
    await click(320, 100);
    await click(640, 120, ["Shift"]);
    await click(60, 120, ["Shift"]);
    await page.getByRole("button", { name: "Ask agent" }).click();
    const input = page.getByRole("textbox", { name: "Question for the agent" });
    await input.fill("Add a dead-letter queue between these");
    await input.press("Enter");
    await waitUntil(() => ui.harness.prompts.length === 1, "the question is sent");
    expect(ui.harness.prompts).toEqual(["Add a dead-letter queue between these"]);
    expect(lastSelection()).toBe(summaryOf("api", "orders-db", "user"));

    await click(600, 520);
    await page.getByRole("button", { name: "Ask agent" }).click();
    await page.getByRole("textbox", { name: "Question for the agent" }).fill("Is anything missing?");
    await page.getByRole("button", { name: "Send" }).click();
    await waitUntil(() => ui.harness.prompts.length === 2, "the second question is sent");
    expect(ui.harness.prompts[1]).toBe("About the board docs/arch.board.json: Is anything missing?");
    await page.close();
  });

  test("the inspector edits what is selected: a node's label, an edge's routing, and groups several into a container", async () => {
    await open();
    await click(320, 100);
    const label = page.getByRole("textbox", { name: "Label", exact: true });
    await label.fill("Gateway");
    await label.press("Enter");
    await waitUntil(() => operations().length === 1, "the label is applied");

    await click(140, 120);
    await page.getByRole("combobox", { name: "Routing" }).selectOption("curved");
    await waitUntil(() => operations().length === 2, "the routing is applied");

    await click(80, 360);
    await click(320, 360, ["Shift"]);
    await page.getByRole("button", { name: "Group into container" }).click();
    await waitUntil(() => operations().length === 3, `the group is made; applied ${JSON.stringify(ui.harness.applied.slice(start))}`);
    expect(operations()).toEqual([
      { op: "update_node", id: "api", label: "Gateway" },
      { op: "update_edge", id: "user-api", routing: "curved" },
      {
        op: "batch",
        ops: [
          { op: "add_node", id: "group", kind: "container", label: "Group", x: -40, y: 240, width: 480, height: 220 },
          { op: "set_parent", ids: ["rect-box", "decide"], parentId: "group" },
        ],
      },
    ]);
    await untilSelection(summaryOf("group"));
    await page.close();
  });

  test("leaves no errors in the page, and the host refused nothing", () => {
    expect(ui.pageErrors).toEqual([]);
    expect(ui.harness.applied.filter(({ error }) => error !== undefined)).toEqual([]);
  });
});
