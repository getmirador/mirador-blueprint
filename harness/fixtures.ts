import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { commitAll, gitOrThrow } from "./git.ts";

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

const boardFile = (board: object) => `${JSON.stringify(board, null, 2)}\n`;
type FixtureBoard = typeof ARCHITECTURE_BOARD;
type FixtureNode = FixtureBoard["nodes"][number];
type FixtureEdge = FixtureBoard["edges"][number];

const withNodes = (board: FixtureBoard, change: (nodes: FixtureNode[]) => FixtureNode[]): FixtureBoard => ({ ...board, nodes: change(board.nodes) });
const withEdges = (board: FixtureBoard, change: (edges: FixtureEdge[]) => FixtureEdge[]): FixtureBoard => ({ ...board, edges: change(board.edges) });
const relabelled = <T extends { id: string }>(id: string, fields: Partial<T>) => (item: T): T => (item.id === id ? { ...item, ...fields } : item);

/**
 * The architecture board as HEAD has it. The working tree's (ARCHITECTURE_BOARD) differs by +1 added (caption), ~3
 * modified (orders-db's label, stripe moved, user-api's label) and −2 removed (queue and its edge api-queue).
 */
export const HEAD_ARCHITECTURE_BOARD: FixtureBoard = (() => {
  const nodes = withNodes(ARCHITECTURE_BOARD, (all) => [
    ...all
      .filter(({ id }) => id !== "caption")
      .map(relabelled<FixtureNode>("orders-db", { label: "Orders" }))
      .map(relabelled<FixtureNode>("stripe", { x: 460 })),
    { id: "queue", kind: "box", shape: "rect", x: 820, y: 420, width: 160, height: 80, label: "Order queue" } as FixtureNode,
  ]);
  return withEdges(nodes, (all) => [...all.map(relabelled<FixtureEdge>("user-api", { label: "HTTP" })), { id: "api-queue", from: "api", to: "queue", routing: "orthogonal", arrowStart: "none", arrowEnd: "arrow" } as FixtureEdge]);
})();

/** The board on main, HEAD's parent: HEAD's without the sticky note and its edge, so +3 added against the working tree. */
export const MAIN_ARCHITECTURE_BOARD: FixtureBoard = withEdges(
  withNodes(HEAD_ARCHITECTURE_BOARD, (all) => all.filter(({ id }) => id !== "note")),
  (all) => all.filter(({ id }) => id !== "note-handler"),
);

/**
 * The board tagged v1.0: three nodes and a legacy one. Against the working tree: +10 added, ~2 modified (api and
 * orders-db weren't in the VPC yet), −2 removed (legacy and api-legacy), and another title.
 */
export const V1_ARCHITECTURE_BOARD = {
  ...ARCHITECTURE_BOARD,
  title: "Checkout v1",
  nodes: [
    ...ARCHITECTURE_BOARD.nodes.filter(({ id }) => id === "user" || id === "api" || id === "orders-db").map(({ parentId: _, ...node }) => node),
    { id: "legacy", kind: "box", shape: "rect", x: 0, y: 320, width: 160, height: 80, label: "Legacy billing" },
  ],
  edges: [...ARCHITECTURE_BOARD.edges.filter(({ id }) => id === "user-api" || id === "api-db"), { id: "api-legacy", from: "api", to: "legacy", routing: "orthogonal", arrowStart: "none", arrowEnd: "arrow" }],
};

/** Files only the git fixture's working tree has: a board whose committed version doesn't parse, and a board git has never seen. */
export const GIT_WORKING_FILES: Record<string, string> = {
  "docs/broken.board.json": boardFile(smallBoard("Fixed")),
  "docs/fresh.board.json": boardFile(smallBoard("Fresh")),
};

export interface FixtureWorkspace {
  folder: string;
  /** Writes the fixture's file as it was at the start. */
  restore(path: string): void;
  write(path: string, text: string): void;
  remove(): void;
}

/**
 * Makes the workspace a git repository with history behind the fixture's files: on main, a commit tagged v1.0, then
 * one tagged v1.1; then HEAD, on the branch feature. The working tree then holds the fixture's files.
 */
function makeHistory(folder: string, write: (path: string, text: string) => void) {
  gitOrThrow(folder, ["init", "--quiet", "--initial-branch=main"]);
  write("docs/arch.board.json", boardFile(V1_ARCHITECTURE_BOARD));
  commitAll(folder, "First board", "2026-01-05T10:00:00Z").tag("v1.0");
  write("docs/arch.board.json", boardFile(MAIN_ARCHITECTURE_BOARD));
  commitAll(folder, "Grow the board", "2026-02-05T10:00:00Z").tag("v1.1");
  gitOrThrow(folder, ["checkout", "--quiet", "-b", "feature"]);
  write("docs/arch.board.json", boardFile(HEAD_ARCHITECTURE_BOARD));
  write("docs/broken.board.json", '{ "schemaVersion": 1, "nodes": [\n');
  commitAll(folder, "Add a queue", "2026-03-05T10:00:00Z");
}

/** A fresh workspace folder with the fixture files; with `git`, a repository with history behind them. */
export function makeFixtureWorkspace({ git = false } = {}): FixtureWorkspace {
  const folder = mkdtempSync(join(tmpdir(), "blueprint-ui-"));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  const files = git ? { ...FIXTURE_FILES, ...GIT_WORKING_FILES } : FIXTURE_FILES;
  if (git) {
    for (const [path, text] of Object.entries(FIXTURE_FILES)) write(path, text);
    makeHistory(folder, write);
  }
  for (const [path, text] of Object.entries(files)) write(path, text);
  return {
    folder,
    restore: (path) => write(path, files[path]!),
    write,
    remove: () => rmSync(folder, { recursive: true, force: true }),
  };
}
