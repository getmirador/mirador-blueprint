import { describe, expect, test } from "bun:test";
import { selectionSummary, SELECTION_LISTED } from "../core/selection.ts";
import { board, sample } from "./helpers.ts";

describe("selectionSummary", () => {
  test("nothing selected is null, and unknown ids are left out", () => {
    expect(selectionSummary(sample(), [])).toBeNull();
    expect(selectionSummary(sample(), ["gone"])).toBeNull();
  });

  test("a node in app_state's words, with its container", () => {
    expect(selectionSummary(sample(), ["api"])).toBe("Selected on the board: 1 node.\n- api rounded box “API Gateway” @(40,80) 160×80; #edge (in vpc)");
  });

  test("a file card names its file and lines", () => {
    expect(selectionSummary(sample(), ["handler"])).toBe("Selected on the board: 1 node.\n- handler file card “Handler” src/pay.ts:10-42 @(700,200) 240×96");
  });

  test("nodes in board order, then edges with their ends", () => {
    expect(selectionSummary(sample(), ["api-pg", "user", "pg"])).toBe(
      [
        "Selected on the board: 2 nodes and 1 edge.",
        "- pg cylinder “Postgres” @(320,80) 160×80 (in vpc)",
        "- user ellipse “User” @(-300,80) 120×80",
        "- api-pg: api → pg.left [orthogonal, dashed, via (260,120)]",
      ].join("\n"),
    );
  });

  test("a long selection is cut short, with a count of the rest", () => {
    const nodes = Array.from({ length: SELECTION_LISTED + 5 }, (_, index) => ({ id: `n${index}`, kind: "box", x: index * 200, y: 0, width: 160, height: 80, label: `N${index}` }));
    const summary = selectionSummary(board({ nodes }), nodes.map(({ id }) => id))!;
    expect(summary.split("\n")).toHaveLength(SELECTION_LISTED + 2);
    expect(summary.split("\n").at(-1)).toBe("- … and 5 more");
  });
});
