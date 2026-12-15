import { describe, expect, test } from "bun:test";
import { arrivalDirection, arrowheadShape, edgeGeometry, edgePath, insetPath, labelAnchor, LOOP_REACH, pathData, quadraticControl } from "../core/geometry.ts";
import type { BoardEdge } from "../core/model.ts";

const left = { x: 0, y: 0, width: 100, height: 60 };
const right = { x: 300, y: 100, width: 100, height: 60 };
const below = { x: 0, y: 300, width: 100, height: 60 };

const edge = (fields: Partial<BoardEdge> = {}): BoardEdge => ({ id: "e", from: { nodeId: "a" }, to: { nodeId: "b" }, routing: "orthogonal", arrowStart: "none", arrowEnd: "arrow", ...fields });

describe("edgePath", () => {
  test("orthogonal between side-by-side nodes turns halfway between them", () => {
    expect(edgePath(edge(), left, right)).toEqual([
      { x: 100, y: 30 },
      { x: 200, y: 30 },
      { x: 200, y: 130 },
      { x: 300, y: 130 },
    ]);
  });

  test("orthogonal between stacked nodes turns halfway down", () => {
    expect(edgePath(edge(), left, below)).toEqual([
      { x: 50, y: 60 },
      { x: 50, y: 300 },
    ]);
    const offset = { ...below, x: 200 };
    expect(edgePath(edge({ from: { nodeId: "a", port: "bottom" }, to: { nodeId: "b", port: "top" } }), left, offset)).toEqual([
      { x: 50, y: 60 },
      { x: 50, y: 180 },
      { x: 250, y: 180 },
      { x: 250, y: 300 },
    ]);
  });

  test("orthogonal from a side to a top makes one corner", () => {
    expect(edgePath(edge({ from: { nodeId: "a", port: "right" }, to: { nodeId: "b", port: "top" } }), left, right)).toEqual([
      { x: 100, y: 30 },
      { x: 350, y: 30 },
      { x: 350, y: 100 },
    ]);
  });

  test("straight joins the facing sides directly, and ports pick the side", () => {
    expect(edgePath(edge({ routing: "straight" }), left, right)).toEqual([
      { x: 100, y: 30 },
      { x: 300, y: 130 },
    ]);
    expect(edgePath(edge({ routing: "straight", to: { nodeId: "b", port: "left" }, from: { nodeId: "a", port: "bottom" } }), left, right)).toEqual([
      { x: 50, y: 60 },
      { x: 300, y: 130 },
    ]);
  });

  test("curved bends its middle off the straight line", () => {
    const [start, middle, end] = edgePath(edge({ routing: "curved" }), left, right);
    expect(start).toEqual({ x: 100, y: 30 });
    expect(end).toEqual({ x: 300, y: 130 });
    expect(middle).toEqual({ x: 200 - 100 * 0.15, y: 80 + 200 * 0.15 });
  });

  test("waypoints are passed through, and the ends face them", () => {
    expect(edgePath(edge({ waypoints: [{ x: 50, y: 150 }] }), left, right)).toEqual([
      { x: 50, y: 60 },
      { x: 50, y: 150 },
      { x: 300, y: 130 },
    ]);
  });

  test("an edge to its own node loops from its right side to its top", () => {
    const loop = edgePath(edge({ to: { nodeId: "a" } }), left, left);
    expect(loop[0]).toEqual({ x: 100, y: 30 });
    expect(loop[1]).toEqual({ x: 100 + LOOP_REACH, y: 30 });
    expect(loop.at(-1)).toEqual({ x: 50, y: 0 });
  });
});

describe("drawing an edge", () => {
  test("the label sits on the middle point, or halfway along the middle segment", () => {
    expect(labelAnchor([{ x: 0, y: 0 }, { x: 10, y: 20 }, { x: 40, y: 0 }])).toEqual({ x: 10, y: 20 });
    expect(labelAnchor([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 200, y: 50 }])).toEqual({ x: 100, y: 25 });
    expect(labelAnchor([{ x: 0, y: 0 }, { x: 100, y: 40 }])).toEqual({ x: 50, y: 20 });
  });

  test("path data: lines for straight and orthogonal, a quadratic through the middle for a curve, Catmull-Rom for more points", () => {
    const points = [{ x: 0, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 0 }];
    expect(pathData(points, "straight")).toBe("M 0 0 L 50 50 L 100 0");
    expect(pathData(points, "orthogonal")).toBe("M 0 0 L 50 50 L 100 0");
    expect(quadraticControl(points[0]!, points[1]!, points[2]!)).toEqual({ x: 50, y: 100 });
    expect(pathData(points, "curved")).toBe("M 0 0 Q 50 100 100 0");
    expect(pathData([...points, { x: 150, y: 50 }], "curved")).toMatch(/^M 0 0 C [-\d. ]+ 50 50 C [-\d. ]+ 100 0 C [-\d. ]+ 150 50$/);
    expect(pathData([{ x: 0.123, y: 1 }, { x: 2, y: 3 }], "curved")).toBe("M 0.12 1 L 2 3");
  });

  test("an arrowhead points the way the edge arrives", () => {
    expect(arrivalDirection([{ x: 0, y: 0 }, { x: 0, y: 10 }], "straight")).toEqual({ x: 0, y: 1 });
    const curved = arrivalDirection([{ x: 0, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 0 }], "curved");
    expect(curved.x).toBeCloseTo(1 / Math.sqrt(5));
    expect(curved.y).toBeCloseTo(-2 / Math.sqrt(5));
    const arrow = arrowheadShape("arrow", { x: 100, y: 0 }, { x: 1, y: 0 }, 10);
    expect(arrow).toEqual({ kind: "polygon", points: [{ x: 100, y: 0 }, { x: 90, y: 5 }, { x: 92, y: 0 }, { x: 90, y: -5 }] });
    expect(arrowheadShape("dot", { x: 0, y: 0 }, { x: 0, y: 1 }, 10)).toEqual({ kind: "circle", center: { x: 0, y: -4 }, radius: 4 });
    expect(arrowheadShape("none", { x: 0, y: 0 }, { x: 1, y: 0 }, 10)).toBeNull();
    expect((arrowheadShape("diamond", { x: 0, y: 0 }, { x: 1, y: 0 }, 10) as { points: unknown[] }).points).toHaveLength(4);
  });

  test("the line stops short of its arrowheads; hit testing and the label use the whole path", () => {
    expect(insetPath([{ x: 0, y: 0 }, { x: 100, y: 0 }], "straight", 0, 7)).toEqual([{ x: 0, y: 0 }, { x: 93, y: 0 }]);
    const drawn = edgeGeometry(edge({ routing: "straight", arrowStart: "dot" }), { x: 0, y: 0, width: 100, height: 60 }, { x: 300, y: 0, width: 100, height: 60 }, 10);
    expect(drawn.points).toEqual([{ x: 100, y: 30 }, { x: 300, y: 30 }]);
    expect(drawn.line).toBe("M 104 30 L 293 30");
    expect(drawn.outline).toBe("M 100 30 L 300 30");
    expect(drawn.label).toEqual({ x: 200, y: 30 });
    expect(drawn.startHead?.kind).toBe("circle");
    expect(drawn.endHead?.kind).toBe("polygon");
  });
});
