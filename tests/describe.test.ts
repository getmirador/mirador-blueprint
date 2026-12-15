import { describe, expect, test } from "bun:test";
import { CONVENTIONS, describeBoard, OPERATIONS_LINE } from "../core/describe.ts";
import { emptyBoard } from "../core/model.ts";
import { applyOperation } from "../core/ops.ts";
import { sample } from "./helpers.ts";

describe("describe", () => {
  test("an empty board says so, with the conventions and the operations", () => {
    expect(describeBoard(emptyBoard())).toBe(`Board “Untitled board”: 0 nodes, 0 edges; grid 20 px, snapping on.\n\nThe board is empty.\n\n${CONVENTIONS}\n\n${OPERATIONS_LINE}`);
  });

  test("lists containers with their nodes indented, file cards with their place in the file, and edges", () => {
    expect(describeBoard(sample())).toBe(
      [
        "Board “Payments”: 6 nodes (1 container, 3 boxes, 1 sticky note, 1 file card), 3 edges; grid 20 px, snapping on.",
        CONVENTIONS,
        [
          "Nodes:",
          "- vpc container “VPC” @(0,0) 600×300; fill #e7f5ff",
          "  - api rounded box “API Gateway” @(40,80) 160×80; #edge",
          "  - pg cylinder “Postgres” @(320,80) 160×80",
          "- user ellipse “User” @(-300,80) 120×80",
          "- note sticky note “Retry on 5xx?” @(700,0) 180×140",
          "- handler file card “Handler” src/pay.ts:10-42 @(700,200) 240×96",
        ].join("\n"),
        [
          "Edges:",
          "- user-api: user → api “HTTPS” [orthogonal]",
          "- api-pg: api → pg.left [orthogonal, dashed, via (260,120)]",
          "- note-handler: note → handler [straight, end none]",
        ].join("\n"),
        OPERATIONS_LINE,
      ].join("\n\n"),
    );
  });

  test("shows bodies, styles, labels left empty, and the rest of an edge's look", () => {
    const board = applyOperation(sample(), {
      op: "batch",
      ops: [
        { op: "add_node", id: "t", kind: "text", x: 0, y: 400, body: "A longer note\nover two lines", style: { color: "#333", fontSize: 24, stroke: "#111", dashed: true } },
        { op: "add_edge", id: "e", from: "t", to: "user", arrowStart: "diamond", arrowEnd: "dot", style: { color: "#f00", strokeWidth: 3 } },
      ],
    }).document;
    const described = describeBoard(board);
    expect(described).toContain("- t text (no label) @(0,400) 200×40; stroke #111, dashed, text #333, font 24, body “A longer note …”");
    expect(described).toContain("- e: t → user [orthogonal, start diamond, end dot, color #f00, width 3]");
  });

  test("warns of nodes that overlap and nodes that reach outside their container", () => {
    const board = applyOperation(sample(), {
      op: "batch",
      ops: [
        { op: "move_nodes", ids: ["pg"], dx: 200, dy: 0 },
        { op: "add_node", id: "copy", x: 710, y: 10 },
      ],
    }).document;
    expect(describeBoard(board)).toContain("Warnings:\n- pg is in container vpc but reaches outside it; move it inside, or resize vpc.\n- note and copy overlap.");
  });

  test("names a board without a title and one without a grid", () => {
    const board = applyOperation(emptyBoard(), { op: "set_meta", title: "", gridSize: null, snapToGrid: false }).document;
    expect(describeBoard(board).split("\n")[0]).toBe("Board Untitled board: 0 nodes, 0 edges; no grid, snapping off.");
  });
});
