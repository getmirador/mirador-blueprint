import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** `src/app.ts`, which the architecture board's file card shows lines 3 to 7 of. */
export const APP_TS = `import { createServer } from "node:http";

export async function handleCheckout(request: Request): Promise<Response> {
  const order = await request.json();
  // Charge the card before reserving stock.
  return Response.json({ id: order.id, status: "paid" }, { status: 201 });
}

export const PORT = 8080;
`;

/** A board with every kind of node and every routing: what the canvas tests draw and drag. */
export const ARCHITECTURE_BOARD = {
  schemaVersion: 1,
  title: "Checkout",
  gridSize: 20,
  snapToGrid: true,
  nodes: [
    { id: "vpc", kind: "container", x: 200, y: 0, width: 560, height: 240, label: "AWS VPC", style: { fill: "#e7f5ff" }, tags: ["prod"] },
    { id: "api", kind: "box", shape: "rounded", x: 240, y: 80, width: 160, height: 80, label: "API Gateway", body: "Rate limits per key", parentId: "vpc", tags: ["edge"] },
    { id: "orders-db", kind: "box", shape: "cylinder", x: 560, y: 80, width: 160, height: 100, label: "Orders DB", parentId: "vpc" },
    { id: "user", kind: "box", shape: "ellipse", x: 0, y: 80, width: 120, height: 80, label: "Shopper" },
    { id: "rect-box", kind: "box", shape: "rect", x: 0, y: 320, width: 160, height: 80, label: "Worker", style: { stroke: "#e03131", dashed: true } },
    { id: "decide", kind: "box", shape: "diamond", x: 240, y: 300, width: 160, height: 120, label: "Paid?" },
    { id: "stripe", kind: "box", shape: "cloud", x: 480, y: 300, width: 180, height: 110, label: "Stripe" },
    { id: "note", kind: "sticky", x: 820, y: 0, width: 180, height: 140, label: "Retry on 5xx?", body: "Ask the payments team" },
    { id: "handler", kind: "file", x: 820, y: 200, width: 300, height: 150, label: "Checkout handler", filePath: "src/app.ts", lineStart: 3, lineEnd: 7, symbol: "handleCheckout" },
    { id: "caption", kind: "text", x: 0, y: 460, width: 320, height: 40, label: "Draft for review" },
  ],
  edges: [
    { id: "user-api", from: "user", to: "api", label: "HTTPS", routing: "orthogonal", arrowStart: "none", arrowEnd: "arrow" },
    { id: "api-db", from: "api", to: "orders-db", label: "SQL", routing: "straight", arrowStart: "dot", arrowEnd: "arrow" },
    { id: "api-decide", from: "api", to: "decide", routing: "curved", arrowStart: "none", arrowEnd: "diamond", style: { dashed: true } },
    { id: "decide-stripe", from: "decide", to: "stripe", routing: "orthogonal", waypoints: [{ x: 440, y: 440 }], arrowStart: "none", arrowEnd: "arrow" },
    { id: "note-handler", from: "note", to: "handler", routing: "straight", arrowStart: "none", arrowEnd: "none" },
  ],
};

const smallBoard = (title: string) => ({
  schemaVersion: 1,
  title,
  gridSize: 20,
  snapToGrid: true,
  nodes: [{ id: "only", kind: "box", shape: "rect", x: 0, y: 0, width: 160, height: 80, label: title }],
  edges: [],
});

export const FIXTURE_FILES: Record<string, string> = {
  "docs/arch.board.json": `${JSON.stringify(ARCHITECTURE_BOARD, null, 2)}\n`,
  "src/app.ts": APP_TS,
  "src/util.ts": "export const twice = (value: number) => value * 2;\n",
  "team.board.json": `${JSON.stringify(smallBoard("Team"), null, 2)}\n`,
  "docs/old/legacy.board.json": `${JSON.stringify(smallBoard("Legacy"), null, 2)}\n`,
  "README.md": "# Shop\n",
};

export interface FixtureWorkspace {
  folder: string;
  /** Writes the fixture's file as it was at the start. */
  restore(path: string): void;
  write(path: string, text: string): void;
  remove(): void;
}

/** A fresh workspace folder with the fixture files. */
export function makeFixtureWorkspace(): FixtureWorkspace {
  const folder = mkdtempSync(join(tmpdir(), "blueprint-ui-"));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  for (const [path, text] of Object.entries(FIXTURE_FILES)) write(path, text);
  return {
    folder,
    restore: (path) => write(path, FIXTURE_FILES[path]!),
    write,
    remove: () => rmSync(folder, { recursive: true, force: true }),
  };
}
