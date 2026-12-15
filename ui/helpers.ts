import { chromium, webkit, type Browser, type Page } from "playwright";
import { makeFixtureWorkspace, type FixtureWorkspace } from "../harness/fixtures.ts";
import { startHarness, type Harness } from "../harness/server.ts";

export interface PageOptions {
  theme?: "light" | "dark";
  width?: number;
  height?: number;
  /** Starts from what the app stored before (its views of boards, the inspector), rather than from nothing. */
  keepStoredView?: boolean;
}

export interface RoomPageOptions {
  readOnly?: boolean;
  theme?: "light" | "dark";
  width?: number;
  height?: number;
  /** What to wait for instead of the board's first node, e.g. the empty room's text. */
  waitFor?: string;
}

export interface UiSession {
  harness: Harness;
  fixtures: FixtureWorkspace;
  browser: Browser;
  /** Uncaught errors and console errors from every page this session opened. */
  pageErrors: string[];
  /** Opens the view on a board, put back as the fixture has it, with a fresh history. */
  openBoard(file?: string, options?: PageOptions): Promise<Page>;
  /** Opens Blueprint's room tab on the harness's room, as its owner, or read-only as a member; waits for the board, or `waitFor`. */
  openRoom(options?: RoomPageOptions): Promise<Page>;
  close(): Promise<void>;
}

export const BROWSER = process.env.BLUEPRINT_UI_BROWSER === "webkit" ? "webkit" : "chromium";

/** A browser and a harness over a fresh copy of the fixture workspace (with `git`, a repository with history); each spec file gets its own. */
export async function startUiSession({ git = false } = {}): Promise<UiSession> {
  const fixtures = makeFixtureWorkspace({ git });
  const harness = startHarness(fixtures.folder);
  const browser = await (BROWSER === "webkit" ? webkit : chromium).launch();
  const pageErrors: string[] = [];
  return {
    harness,
    fixtures,
    browser,
    pageErrors,
    async openBoard(file = "docs/arch.board.json", { theme = "light", width = 1280, height = 760, keepStoredView = false }: PageOptions = {}) {
      fixtures.restore(file);
      harness.load(file);
      const page = await browser.newPage({ viewport: { width, height }, colorScheme: theme });
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("console", (message) => message.type() === "error" && pageErrors.push(message.text()));
      await page.goto(`${harness.origin}/?theme=${theme}${keepStoredView ? "" : "&fresh=1"}`);
      await page.locator(".bp-canvas svg [data-node-id]").first().waitFor({ state: "attached" });
      return page;
    },
    async openRoom({ readOnly = false, theme = "light", width = 1280, height = 760, waitFor = ".bp-canvas svg [data-node-id]" }: RoomPageOptions = {}) {
      const page = await browser.newPage({ viewport: { width, height }, colorScheme: theme });
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("console", (message) => message.type() === "error" && pageErrors.push(message.text()));
      await page.goto(`${harness.origin}/room?theme=${theme}${readOnly ? "&readOnly=1" : ""}`);
      await page.locator(waitFor).first().waitFor({ state: "attached" });
      return page;
    },
    async close() {
      await browser.close();
      harness.stop();
      fixtures.remove();
    },
  };
}

/** Polls a condition on the test's side, such as what the harness recorded, until it holds. */
export async function waitUntil(condition: () => boolean, what: string, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting until ${what}`);
    await Bun.sleep(20);
  }
}

/** A node's group on the canvas. */
export const nodeOn = (page: Page, id: string) => page.locator(`.bp-canvas [data-node-id="${id}"]`);
export const edgeOn = (page: Page, id: string) => page.locator(`.bp-canvas .bp-edge[data-edge-id="${id}"]`);

/** The middle of an element on screen. */
export async function centreOf(page: Page, selector: string) {
  const box = (await page.locator(selector).first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The viewport the canvas shows: its zoom and the board point at its top-left corner. */
export async function viewportOf(page: Page) {
  return page.locator(".bp-world").evaluate((group) => {
    const matrix = (group as SVGGElement).transform.baseVal.consolidate()!.matrix;
    return { zoom: matrix.a, x: -matrix.e / matrix.a, y: -matrix.f / matrix.a };
  });
}

/** Drags with the mouse from one screen point to another in steps. */
export async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, { steps = 8, shift = false } = {}) {
  await page.mouse.move(from.x, from.y);
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
  if (shift) await page.keyboard.up("Shift");
}

/** Where a board point is on the screen. */
export async function screenOf(page: Page, point: { x: number; y: number }) {
  const view = await viewportOf(page);
  const box = (await page.locator(".bp-canvas").boundingBox())!;
  return { x: box.x + (point.x - view.x) * view.zoom, y: box.y + (point.y - view.y) * view.zoom };
}

/** The operations the view applied (not the agent's), by name. */
export const userOperations = (harness: Harness) => harness.applied.filter(({ author }) => author === "you").map(({ operation }) => operation);

/** The node as the harness's board has it now. */
export const boardNode = (harness: Harness, id: string) => harness.state().document.nodes.find((node) => node.id === id);
