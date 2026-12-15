import { describe, expect, test } from "bun:test";
import {
  addEdgeOperation,
  addNodeOperation,
  deleteOperation,
  dropTarget,
  groupingRect,
  marqueeSelection,
  moveOperation,
  nodeAtPoint,
  nudgeOperation,
  movedPositions,
  reparentOperations,
  resizedRect,
  resizeOperation,
  snap,
  snappedDelta,
} from "../core/interaction.ts";
import { takenIds } from "../core/ids.ts";
import { DEFAULT_SIZES } from "../core/model.ts";
import { applyChecked, nodeOf, sample } from "./helpers.ts";

describe("dragging nodes", () => {
  test("snapping follows the board's grid", () => {
    expect(snap(29, 20, true)).toBe(20);
    expect(snap(31, 20, true)).toBe(40);
    expect(snap(31.234, 20, false)).toBe(31.23);
    expect(snap(31, undefined, true)).toBe(31);
  });

  test("the lead node lands on the grid and the rest keep their places relative to it", () => {
    const board = sample();
    expect(snappedDelta(board, nodeOf(board, "api")!, 33, -12)).toEqual({ x: 40, y: -20 });
    expect(snappedDelta({ ...board, snapToGrid: false }, nodeOf(board, "api")!, 33, -12)).toEqual({ x: 33, y: -12 });
  });

  test("a container's contents move with it in the preview, and the operation names only the container", () => {
    const board = sample();
    const delta = { x: 100, y: 40 };
    expect([...movedPositions(board, ["vpc", "api"], delta)]).toEqual([
      ["vpc", { x: 100, y: 40 }],
      ["api", { x: 140, y: 120 }],
      ["pg", { x: 420, y: 120 }],
    ]);
    const operation = moveOperation(board, ["vpc", "api"], delta)!;
    expect(operation).toEqual({ op: "move_nodes", positions: [{ id: "vpc", x: 100, y: 40 }] });
    const moved = applyChecked(board, operation).document;
    expect(nodeOf(moved, "pg")).toMatchObject({ x: 420, y: 120 });
    expect(moveOperation(board, ["api"], { x: 0, y: 0 })).toBeNull();
  });

  test("a nudge moves the roots of what is selected by a distance, so nudges sent before the board comes back add up", () => {
    const board = sample();
    const operation = nudgeOperation(board, ["vpc", "api"], { x: 20, y: 0 })!;
    expect(operation).toEqual({ op: "move_nodes", ids: ["vpc"], dx: 20, dy: 0 });
    const twice = applyChecked(applyChecked(board, operation).document, operation).document;
    expect(nodeOf(twice, "vpc")).toMatchObject({ x: 40, y: 0 });
    expect(nodeOf(twice, "pg")).toMatchObject({ x: 360, y: 80 });
    expect(nudgeOperation(board, ["api"], { x: 0, y: 0 })).toBeNull();
  });

  test("the drop target is the innermost container under the pointer, never what is dragged", () => {
    const board = sample();
    expect(dropTarget(board, ["user"], { x: 300, y: 250 })).toBe("vpc");
    expect(dropTarget(board, ["vpc"], { x: 300, y: 250 })).toBeUndefined();
    expect(dropTarget(board, ["api"], { x: 1000, y: 1000 })).toBeUndefined();
    expect(reparentOperations(board, ["api"], "vpc")).toEqual([]);
    expect(reparentOperations(board, ["api", "user"], undefined)).toEqual([{ op: "set_parent", ids: ["api"], parentId: null }]);
    expect(reparentOperations(board, ["user"], "vpc")).toEqual([{ op: "set_parent", ids: ["user"], parentId: "vpc" }]);
  });
});

describe("resizing", () => {
  const rect = { x: 40, y: 80, width: 160, height: 80 };

  test("a corner moves its two edges, snapped, and an edge handle only its own", () => {
    expect(resizedRect(rect, "se", 33, 18, 20, true)).toEqual({ x: 40, y: 80, width: 200, height: 100 });
    expect(resizedRect(rect, "nw", -21, 0, 20, true)).toEqual({ x: 20, y: 80, width: 180, height: 80 });
    expect(resizedRect(rect, "e", 10, 500, 20, false)).toEqual({ x: 40, y: 80, width: 170, height: 80 });
    expect(resizedRect(rect, "n", 999, 999, 20, true)).toEqual({ x: 40, y: 140, width: 160, height: 20 });
  });

  test("the operation carries the whole rectangle, or nothing when it didn't change", () => {
    const board = sample();
    const api = nodeOf(board, "api")!;
    const operation = resizeOperation(api, { x: 20, y: 80, width: 180, height: 80 })!;
    expect(operation).toEqual({ op: "resize_node", id: "api", x: 20, y: 80, width: 180, height: 80 });
    expect(nodeOf(applyChecked(board, operation).document, "api")).toMatchObject({ x: 20, width: 180 });
    expect(resizeOperation(api, api)).toBeNull();
  });
});

describe("selecting, deleting, grouping and making", () => {
  test("a marquee takes the nodes wholly inside it and the edges whose whole path is", () => {
    const board = sample();
    expect(marqueeSelection(board, { x: 20, y: 60, width: 480, height: 120 })).toEqual(["api", "pg", "api-pg"]);
    expect(marqueeSelection(board, { x: 210, y: 60, width: 300, height: 120 })).toEqual(["pg"]);
  });

  test("deleting nodes takes their edges; edges between kept nodes go first, as a batch", () => {
    const board = sample();
    expect(deleteOperation(board, ["api", "user-api"])).toEqual({ op: "delete_nodes", ids: ["api"] });
    const both = deleteOperation(board, ["note", "api-pg"])!;
    expect(both).toEqual({ op: "batch", ops: [{ op: "delete_edges", ids: ["api-pg"] }, { op: "delete_nodes", ids: ["note"] }] });
    applyChecked(board, both);
    expect(deleteOperation(board, ["gone"])).toBeNull();
  });

  test("a container made around nodes leaves room for its label and sits on the grid", () => {
    expect(groupingRect([{ x: 40, y: 80, width: 160, height: 80 }, { x: 320, y: 80, width: 160, height: 80 }], 20)).toEqual({ x: 0, y: 20, width: 520, height: 180 });
    expect(groupingRect([], 20)).toBeNull();
  });

  test("a node made on the canvas gets a free id from its label, centred on the click and snapped", () => {
    const board = sample();
    const taken = new Set([...takenIds(board), "box"]);
    const box = addNodeOperation(board, { kind: "box", shape: "cylinder" }, { x: 105, y: 409 }, DEFAULT_SIZES.box, taken);
    expect(box).toEqual({ op: "add_node", id: "box-2", kind: "box", shape: "cylinder", label: "Box", x: 20, y: 360 });
    applyChecked(board, box);
    const file = addNodeOperation(board, { kind: "file", filePath: "src/app.ts", label: "app.ts", area: { x: 0, y: 500, width: 300, height: 130 } }, { x: 0, y: 0 }, DEFAULT_SIZES.file, taken);
    expect(file).toEqual({ op: "add_node", id: "app-ts", kind: "file", filePath: "src/app.ts", label: "app.ts", x: 0, y: 500, width: 300, height: 140 });
    applyChecked(board, file);
    expect(addEdgeOperation("api", "note", takenIds(board))).toEqual({ op: "add_edge", id: "api-to-note", from: "api", to: "note" });
  });
});

test("the node at a point is the topmost drawn there, and a container counts by its whole area", () => {
  const board = sample();
  expect(nodeAtPoint(board, { x: 100, y: 100 })?.id).toBe("api");
  expect(nodeAtPoint(board, { x: 250, y: 250 })?.id).toBe("vpc");
  expect(nodeAtPoint(board, { x: 100, y: 100 }, "vpc")).toBeUndefined();
  expect(nodeAtPoint(board, { x: 2000, y: 0 })).toBeUndefined();
});
