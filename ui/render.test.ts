import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { BROWSER, edgeOn, nodeOn, startUiSession, type UiSession } from "./helpers.ts";

describe(`drawing the board (${BROWSER})`, () => {
  let ui: UiSession;

  beforeAll(async () => {
    ui = await startUiSession();
  });

  afterAll(async () => {
    await ui.close();
  });

  for (const theme of ["light", "dark"] as const) {
    test(`every kind of node, every box shape and every routing draws in the ${theme} theme`, async () => {
      const page = await ui.openBoard("docs/arch.board.json", { theme });
      for (const shape of ["rect", "rounded", "diamond", "cylinder", "ellipse", "cloud"]) expect(await page.locator(`[data-kind="box"][data-shape="${shape}"]`).count()).toBe(1);
      for (const kind of ["container", "sticky", "file", "text"]) expect(await page.locator(`[data-node-id][data-kind="${kind}"]`).count()).toBeGreaterThan(0);
      for (const routing of ["orthogonal", "curved", "straight"]) expect(await page.locator(`.bp-edge[data-routing="${routing}"]`).count()).toBeGreaterThan(0);

      expect(await nodeOn(page, "api").textContent()).toContain("API Gateway");
      expect(await nodeOn(page, "api").textContent()).toContain("Rate limits per key");
      expect(await nodeOn(page, "api").locator(".bp-tag").textContent()).toBe("#edge");
      expect(await nodeOn(page, "vpc").textContent()).toContain("AWS VPC");
      expect(await nodeOn(page, "note").textContent()).toContain("Ask the payments team");
      expect(await nodeOn(page, "caption").textContent()).toBe("Draft for review");
      expect(await nodeOn(page, "orders-db").locator(".cylinder-top").count()).toBe(1);
      expect(await page.locator('.bp-edge-label[data-edge-id="user-api"]').textContent()).toBe("HTTPS");

      expect(await edgeOn(page, "api-db").locator("circle.head").count()).toBe(1);
      expect(await edgeOn(page, "api-db").locator("polygon.head").count()).toBe(1);
      expect(await edgeOn(page, "note-handler").locator(".head").count()).toBe(0);
      expect(await edgeOn(page, "api-decide").locator("path.line").getAttribute("d")).toContain(" Q ");
      expect(await edgeOn(page, "api-decide").locator("path.line").getAttribute("stroke-dasharray")).not.toBeNull();

      const snippet = nodeOn(page, "handler").locator(".snippet");
      await snippet.waitFor();
      expect(await snippet.getAttribute("data-first-line")).toBe("3");
      expect(await snippet.textContent()).toContain("export async function handleCheckout");
      await page.close();
    });
  }

  test("the canvas takes Mirador's theme: a box is filled from the panel colour, light or dark", async () => {
    const fills: string[] = [];
    for (const theme of ["light", "dark"] as const) {
      const page = await ui.openBoard("docs/arch.board.json", { theme });
      fills.push(await nodeOn(page, "rect-box").locator(".shape").evaluate((shape) => getComputedStyle(shape).fill));
      expect(await page.locator(".bp-canvas").evaluate((canvas) => getComputedStyle(canvas).backgroundColor)).toBe(theme === "light" ? "rgb(255, 255, 255)" : "rgb(18, 19, 23)");
      await page.close();
    }
    expect(fills[0]).toBe("rgb(255, 255, 255)");
    expect(fills[1]).toBe("rgb(21, 22, 26)");
  });

  test("leaves no errors in the page", () => {
    expect(ui.pageErrors).toEqual([]);
  });
});
