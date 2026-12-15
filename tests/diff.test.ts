import { describe, expect, test } from "bun:test";
import { describeDiff, diffBoards, diffCounts, diffDecorations, diffSummary, type BoardDiff } from "../core/diff.ts";
import { parseBoard, serializeBoard } from "../core/document.ts";
import type { BoardDocument } from "../core/model.ts";
import { applyOperation } from "../core/ops.ts";
import { sample } from "./helpers.ts";

const after = (before: BoardDocument, ...ops: object[]) => ops.reduce<BoardDocument>((board, op) => applyOperation(board, op).document, before);

const changeOf = (diff: BoardDiff, id: string) => diff.changes.find((change) => change.id === id);
const summaryOf = (diff: BoardDiff, id: string) => changeOf(diff, id)?.summary;

describe("diffBoards", () => {
  test("an unchanged board has no changes, even after a round trip through the file and with another viewport", () => {
    const before = sample();
    const reread = parseBoard(serializeBoard({ ...before, viewport: { x: 10, y: 20, zoom: 2 } }));
    const diff = diffBoards(before, reread);
    expect(diff).toEqual({ isNewFile: false, changes: [], removedNodes: [], removedEdges: [], meta: [] });
    expect(diffSummary(diff, "HEAD")).toBe("No changes vs HEAD");
  });

  test("a board that wasn't at the baseline is new: everything on it is added", () => {
    const board = sample();
    const diff = diffBoards(null, board);
    expect(diff.isNewFile).toBe(true);
    expect(diff.changes.every(({ status }) => status === "added")).toBe(true);
    expect(diff.changes.map(({ id }) => id)).toEqual([...board.nodes, ...board.edges].map(({ id }) => id));
    expect(diff.removedNodes).toEqual([]);
    expect(diff.meta).toEqual([]);
    expect(diffSummary(diff, "v1.0")).toBe("New board (not at v1.0)");
    expect(diffCounts(diff)).toEqual({ added: 9, modified: 0, removed: 0, layoutOnly: 0 });
  });

  test("added nodes and edges", () => {
    const before = sample();
    const diff = diffBoards(
      before,
      after(before, { op: "add_node", id: "cache", kind: "box", shape: "cylinder", label: "Cache", x: 300, y: 400 }, { op: "add_edge", id: "api-cache", from: "api", to: "cache", label: "reads" }),
    );
    expect(diff.changes).toEqual([
      { id: "cache", target: "node", status: "added", name: "Cache", words: "cylinder “Cache” (cache)", summary: "Added", layoutOnly: false },
      { id: "api-cache", target: "edge", status: "added", name: "reads", words: "edge api → cache “reads” (api-cache)", summary: "Added", layoutOnly: false },
    ]);
    expect(diffSummary(diff, "HEAD")).toBe("+2 added");
  });

  test("removed nodes and their edges become ghosts, with the baseline's fields", () => {
    const before = sample();
    const diff = diffBoards(before, after(before, { op: "delete_nodes", ids: ["user"] }));
    expect(diff.removedNodes).toEqual([before.nodes.find(({ id }) => id === "user")!]);
    expect(diff.removedEdges).toEqual([before.edges.find(({ id }) => id === "user-api")!]);
    expect(diff.changes.map(({ id, status, name }) => [id, status, name])).toEqual([
      ["user", "removed", "User"],
      ["user-api", "removed", "HTTPS"],
    ]);
    expect(diffSummary(diff, "HEAD")).toBe("−2 removed");
  });

  test("deleting a baseline node, then undoing it, leaves no change", () => {
    const before = sample();
    const deleted = applyOperation(before, { op: "delete_nodes", ids: ["pg"] });
    expect(diffBoards(before, deleted.document).removedNodes.map(({ id }) => id)).toEqual(["pg"]);
    const undone = applyOperation(deleted.document, deleted.inverse).document;
    expect(diffBoards(before, undone).changes).toEqual([]);
  });

  test("re-adding a deleted node with the same id and fields restores it to unchanged", () => {
    const before = sample();
    const user = before.nodes.find(({ id }) => id === "user")!;
    const readded = after(before, { op: "delete_nodes", ids: ["user"] }, { op: "add_node", ...user }, { op: "add_edge", ...before.edges.find(({ id }) => id === "user-api")! });
    expect(diffBoards(before, readded).changes).toEqual([]);
  });

  describe("modified nodes", () => {
    const cases: [string, object, string][] = [
      ["a label", { op: "update_node", id: "pg", label: "Orders DB" }, "Label changed: “Postgres” → “Orders DB”"],
      ["a body", { op: "update_node", id: "pg", body: "Primary" }, "Body added"],
      ["a shape", { op: "update_node", id: "pg", shape: "rect" }, "Shape: cylinder → rect"],
      ["a style", { op: "update_node", id: "pg", style: { fill: "#ffe8cc", dashed: true } }, "Fill changed, dashed"],
      ["a font size", { op: "update_node", id: "pg", style: { fontSize: 18 } }, "Font size default → 18"],
      ["tags", { op: "update_node", id: "api", tags: ["public"] }, "Tags +public −edge"],
      ["a container", { op: "set_parent", ids: ["pg"], parentId: null }, "Container: “VPC” → top level"],
      ["a file card's lines", { op: "update_node", id: "handler", lineStart: 15, lineEnd: 60 }, "File lines 10–42 → 15–60"],
      ["a file card's file and symbol", { op: "update_node", id: "handler", filePath: "src/charge.ts", symbol: "charge" }, "File: src/pay.ts → src/charge.ts, symbol: none → charge"],
    ];
    for (const [what, op, summary] of cases) {
      test(`${what}`, () => {
        const before = sample();
        const id = (op as { id?: string; ids?: string[] }).id ?? (op as { ids: string[] }).ids[0]!;
        const diff = diffBoards(before, after(before, op));
        expect(diff.changes.map(({ id: changed, status }) => [changed, status])).toEqual([[id, "modified"]]);
        expect(summaryOf(diff, id)).toBe(summary);
        expect(changeOf(diff, id)!.layoutOnly).toBe(false);
      });
    }

    test("moving a node is a layout-only change that says it moved; moving it back is no change", () => {
      const before = sample();
      const moved = after(before, { op: "move_nodes", ids: ["user"], dx: 40, dy: 0 });
      const diff = diffBoards(before, moved);
      expect(changeOf(diff, "user")).toMatchObject({ status: "modified", summary: "Moved", layoutOnly: true });
      expect(diffCounts(diff)).toEqual({ added: 0, modified: 1, removed: 0, layoutOnly: 1 });
      expect(diffBoards(before, after(moved, { op: "move_nodes", ids: ["user"], dx: -40, dy: 0 })).changes).toEqual([]);
    });

    test("moving a container moves what it holds, and each of them counts as moved", () => {
      const before = sample();
      const diff = diffBoards(before, after(before, { op: "move_nodes", ids: ["vpc"], dx: 0, dy: 40 }));
      expect(diff.changes.map(({ id, summary }) => [id, summary])).toEqual([
        ["vpc", "Moved"],
        ["api", "Moved"],
        ["pg", "Moved"],
        ["api-pg", "Bends moved"],
      ]);
    });

    test("a move with other changes lists the move first, and isn't layout-only", () => {
      const before = sample();
      const diff = diffBoards(before, after(before, { op: "resize_node", id: "pg", x: 340, y: 80, width: 200, height: 100 }, { op: "update_node", id: "pg", label: "Orders" }));
      expect(changeOf(diff, "pg")).toMatchObject({ summary: "Moved, resized, label changed: “Postgres” → “Orders”", layoutOnly: false });
    });

    test("a resize alone is layout-only", () => {
      const before = sample();
      expect(changeOf(diffBoards(before, after(before, { op: "resize_node", id: "note", width: 220, height: 140 })), "note")).toMatchObject({ summary: "Resized", layoutOnly: true });
    });

    test("a node whose kind changed (an edit outside Blueprint) says so", () => {
      const before = sample();
      const raw = JSON.parse(serializeBoard(before));
      raw.nodes = raw.nodes.map((node: { id: string }) => (node.id === "note" ? { ...node, kind: "text" } : node));
      expect(summaryOf(diffBoards(before, parseBoard(JSON.stringify(raw))), "note")).toBe("Kind: sticky note → text");
    });

    test("the drawing order alone isn't a change", () => {
      const before = sample();
      expect(diffBoards(before, after(before, { op: "reorder_node", id: "user", to: "front" })).changes).toEqual([]);
    });
  });

  describe("modified edges", () => {
    const cases: [string, object, string][] = [
      ["a label and a dash", { op: "update_edge", id: "user-api", label: "gRPC", style: { dashed: true } }, "Label: “HTTPS” → “gRPC”, dashed"],
      ["a removed label", { op: "update_edge", id: "user-api", label: null }, "Label: “HTTPS” → none"],
      ["an end on another node", { op: "update_edge", id: "user-api", to: "pg" }, "End: “API Gateway” → “Postgres”"],
      ["a port", { op: "update_edge", id: "api-pg", to: { nodeId: "pg", port: "top" } }, "End port: left → top"],
      ["a start port", { op: "update_edge", id: "user-api", from: { nodeId: "user", port: "right" } }, "Start port: auto → right"],
      ["routing", { op: "update_edge", id: "user-api", routing: "curved" }, "Routing: orthogonal → curved"],
      ["new bends", { op: "update_edge", id: "user-api", waypoints: [{ x: 0, y: 0 }] }, "Bends: 0 → 1"],
      ["moved bends", { op: "update_edge", id: "api-pg", waypoints: [{ x: 280, y: 120 }] }, "Bends moved"],
      ["arrowheads", { op: "update_edge", id: "note-handler", arrowStart: "dot", arrowEnd: "arrow" }, "Start arrow: none → dot, end arrow: none → arrow"],
      ["a colour and width", { op: "update_edge", id: "api-pg", style: { color: "#e03131", strokeWidth: 3, dashed: null } }, "Colour changed, solid, line width default → 3"],
    ];
    for (const [what, op, summary] of cases) {
      test(`${what}`, () => {
        const before = sample();
        const { id } = op as { id: string };
        const diff = diffBoards(before, after(before, op));
        expect(diff.changes.map(({ id: changed, status }) => [changed, status])).toEqual([[id, "modified"]]);
        expect(summaryOf(diff, id)).toBe(summary);
      });
    }

    test("an edge whose ends stayed put isn't changed when the nodes it joins move", () => {
      const before = sample();
      const diff = diffBoards(before, after(before, { op: "move_nodes", ids: ["note"], dx: 20, dy: 0 }));
      expect(diff.changes.map(({ id }) => id)).toEqual(["note"]);
    });

    test("a list name for an edge without a label is its ends", () => {
      const before = sample();
      const diff = diffBoards(before, after(before, { op: "update_edge", id: "note-handler", routing: "orthogonal" }));
      expect(changeOf(diff, "note-handler")!.name).toBe("Retry on 5xx? → Handler");
    });
  });

  test("the board's own settings", () => {
    const before = sample();
    const diff = diffBoards(before, after(before, { op: "set_meta", title: "Payments v2", gridSize: 10, snapToGrid: false }));
    expect(diff.changes).toEqual([]);
    expect(diff.meta).toEqual(["title: “Payments” → “Payments v2”", "grid size: 20 → 10", "snap to grid turned off"]);
    expect(diffSummary(diff, "HEAD")).toBe("title: “Payments” → “Payments v2”, grid size: 20 → 10, snap to grid turned off");
  });

  test("the summary counts each kind of change", () => {
    const before = sample();
    const diff = diffBoards(
      before,
      after(before, { op: "add_node", id: "cache", label: "Cache", x: 300, y: 400 }, { op: "update_node", id: "pg", label: "PG" }, { op: "delete_nodes", ids: ["note"] }, { op: "set_meta", title: "Pay" }),
    );
    expect(diffCounts(diff)).toEqual({ added: 1, modified: 1, removed: 2, layoutOnly: 0 });
    expect(diffSummary(diff, "main")).toBe("+1 added, ~1 modified, −2 removed, title: “Payments” → “Pay”");
  });
});

describe("diffDecorations", () => {
  const before = sample();
  const diff = diffBoards(
    before,
    after(before, { op: "add_node", id: "cache", label: "Cache", x: 300, y: 400 }, { op: "move_nodes", ids: ["user"], dx: 20, dy: 0 }, { op: "update_node", id: "user", label: "Shopper" }, { op: "delete_edges", ids: ["note-handler"] }),
  );

  test("tones and tooltips for what was added, changed and removed, and ghosts for the removed", () => {
    const decorations = diffDecorations(diff, null, { ref: "HEAD" })!;
    expect([...decorations.items!]).toEqual([
      ["user", { tone: "modified", title: "Changed since HEAD: Moved, label changed: “User” → “Shopper”" }],
      ["cache", { tone: "added", title: "Added since HEAD" }],
      ["note-handler", { tone: "removed", title: "Removed since HEAD" }],
    ]);
    expect(decorations.ghosts).toEqual({ nodes: [], edges: [before.edges.find(({ id }) => id === "note-handler")!] });
  });

  test("hiding the removed drops the ghosts and their marks", () => {
    const decorations = diffDecorations(diff, null, { ref: "HEAD", showRemoved: false })!;
    expect(decorations.ghosts).toBeUndefined();
    expect(decorations.items!.has("note-handler")).toBe(false);
    expect(decorations.items!.get("cache")?.tone).toBe("added");
  });

  test("what the agent just touched takes the agent's tone and keeps the comparison's words; ghosts stay ghosts", () => {
    const decorations = diffDecorations(diff, { ids: ["user", "pg", "note-handler"] }, { ref: "HEAD" })!;
    expect(decorations.items!.get("user")).toEqual({ tone: "touched", title: "Just changed by the agent. Changed since HEAD: Moved, label changed: “User” → “Shopper”" });
    expect(decorations.items!.get("pg")).toEqual({ tone: "touched", title: "Just changed by the agent" });
    expect(decorations.items!.get("note-handler")?.tone).toBe("removed");
    expect(decorations.items!.get("cache")?.tone).toBe("added");
  });

  test("without a comparison, only what the agent touched; nothing at all without either", () => {
    expect([...diffDecorations(null, { ids: ["api"] })!.items!]).toEqual([["api", { tone: "touched", title: "Just changed by the agent" }]]);
    expect(diffDecorations(null, null)).toBeUndefined();
  });
});

test("describeDiff puts the comparison in words for the agent", () => {
  const before = sample();
  const diff = diffBoards(before, after(before, { op: "add_node", id: "cache", kind: "box", shape: "cylinder", label: "Cache", x: 300, y: 400 }, { op: "update_edge", id: "user-api", label: "gRPC" }, { op: "delete_nodes", ids: ["note"] }));
  expect(describeDiff(diff, "HEAD", "docs/pay.board.json")).toBe(
    [
      "docs/pay.board.json compared with HEAD: +1 added, ~1 modified, −2 removed.",
      "- Added cylinder “Cache” (cache)",
      "- Changed edge user → api “gRPC” (user-api): Label: “HTTPS” → “gRPC”",
      "- Removed sticky note “Retry on 5xx?” (note)",
      "- Removed edge note → handler (note-handler)",
    ].join("\n"),
  );
});
