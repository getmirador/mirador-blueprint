import { isContainer, type Arrowhead, type BoardDocument, type BoardEdge, type BoardNode, type Point, type Port, type Routing } from "./model.ts";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Side = Exclude<Port, "auto">;

export const centerOf = ({ x, y, width, height }: Rect): Point => ({ x: x + width / 2, y: y + height / 2 });

export const containsRect = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

export const overlapsRect = (one: Rect, other: Rect) =>
  one.x < other.x + other.width && other.x < one.x + one.width && one.y < other.y + other.height && other.y < one.y + one.height;

export const containsPoint = (rect: Rect, { x, y }: Point, margin = 0) =>
  x >= rect.x - margin && x <= rect.x + rect.width + margin && y >= rect.y - margin && y <= rect.y + rect.height + margin;

export function boundsOf(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const left = Math.min(...rects.map(({ x }) => x));
  const top = Math.min(...rects.map(({ y }) => y));
  const right = Math.max(...rects.map(({ x, width }) => x + width));
  const bottom = Math.max(...rects.map(({ y, height }) => y + height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The side of the node that faces a point, weighing the node's own proportions. */
export function sideFacing(rect: Rect, toward: Point): Side {
  const center = centerOf(rect);
  const dx = (toward.x - center.x) / Math.max(rect.width, 1);
  const dy = (toward.y - center.y) / Math.max(rect.height, 1);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}

export function sideMidpoint({ x, y, width, height }: Rect, side: Side): Point {
  switch (side) {
    case "top":
      return { x: x + width / 2, y };
    case "right":
      return { x: x + width, y: y + height / 2 };
    case "bottom":
      return { x: x + width / 2, y: y + height };
    case "left":
      return { x, y: y + height / 2 };
  }
}

export const isHorizontal = (side: Side) => side === "left" || side === "right";

export function nodesById(board: BoardDocument): Map<string, BoardNode> {
  return new Map(board.nodes.map((node) => [node.id, node]));
}

export function childrenByParent(board: BoardDocument): Map<string | undefined, BoardNode[]> {
  const children = new Map<string | undefined, BoardNode[]>();
  for (const node of board.nodes) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node]);
  return children;
}

/** Every node inside the container, at any depth, in board order. */
export function descendantsOf(board: BoardDocument, containerId: string): BoardNode[] {
  const children = childrenByParent(board);
  const found: BoardNode[] = [];
  const visit = (id: string) => {
    for (const child of children.get(id) ?? []) {
      found.push(child);
      visit(child.id);
    }
  };
  visit(containerId);
  const order = new Map(board.nodes.map((node, index) => [node.id, index]));
  return found.sort((one, other) => order.get(one.id)! - order.get(other.id)!);
}

export function depthOf(nodes: ReadonlyMap<string, BoardNode>, node: BoardNode): number {
  let depth = 0;
  for (let parentId = node.parentId; parentId !== undefined && depth <= nodes.size; parentId = nodes.get(parentId)?.parentId) depth++;
  return depth;
}

/**
 * The order to draw the nodes in, back to front: containers first, outer ones before inner ones, so they lie beneath
 * what they hold; then every other node in board order.
 */
export function paintOrder(board: BoardDocument): BoardNode[] {
  const nodes = nodesById(board);
  const containers = board.nodes.filter(isContainer).map((node, index) => ({ node, index, depth: depthOf(nodes, node) }));
  containers.sort((one, other) => one.depth - other.depth || one.index - other.index);
  return [...containers.map(({ node }) => node), ...board.nodes.filter((node) => !isContainer(node))];
}

/** How far an edge from a node to itself reaches out of the node. */
export const LOOP_REACH = 40;
/** How far a curved edge's middle leaves the straight line, as a share of its length. */
export const CURVE_BULGE = 0.15;

/**
 * The points an edge passes through, ends included: where the canvas draws it and where an Excalidraw export puts its
 * arrow. A curved edge without bends passes through its middle point, off the straight line.
 */
export function edgePath(edge: BoardEdge, from: Rect, to: Rect): Point[] {
  const bends = edge.waypoints ?? [];
  if (edge.from.nodeId === edge.to.nodeId && bends.length === 0) {
    const start = sideMidpoint(from, "right");
    const end = sideMidpoint(from, "top");
    return [start, { x: start.x + LOOP_REACH, y: start.y }, { x: start.x + LOOP_REACH, y: end.y - LOOP_REACH }, { x: end.x, y: end.y - LOOP_REACH }, end];
  }
  const startSide: Side = edge.from.port ?? sideFacing(from, bends[0] ?? centerOf(to));
  const endSide: Side = edge.to.port ?? sideFacing(to, bends.at(-1) ?? centerOf(from));
  const start = sideMidpoint(from, startSide);
  const end = sideMidpoint(to, endSide);
  if (bends.length > 0) return [start, ...bends, end];
  if (edge.routing === "curved") {
    const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    return [start, { x: middle.x - (end.y - start.y) * CURVE_BULGE, y: middle.y + (end.x - start.x) * CURVE_BULGE }, end];
  }
  if (edge.routing === "orthogonal" && start.x !== end.x && start.y !== end.y) {
    if (isHorizontal(startSide) && isHorizontal(endSide)) {
      const turn = (start.x + end.x) / 2;
      return [start, { x: turn, y: start.y }, { x: turn, y: end.y }, end];
    }
    if (!isHorizontal(startSide) && !isHorizontal(endSide)) {
      const turn = (start.y + end.y) / 2;
      return [start, { x: start.x, y: turn }, { x: end.x, y: turn }, end];
    }
    return [start, isHorizontal(startSide) ? { x: end.x, y: start.y } : { x: start.x, y: end.y }, end];
  }
  return [start, end];
}

const midpoint = (one: Point, other: Point): Point => ({ x: (one.x + other.x) / 2, y: (one.y + other.y) / 2 });

/** Where an edge's label sits: its middle point, or halfway along its middle segment. */
export function labelAnchor(path: readonly Point[]): Point {
  if (path.length % 2 === 1) return path[(path.length - 1) / 2]!;
  return midpoint(path[path.length / 2 - 1]!, path[path.length / 2]!);
}

/**
 * The control point of the quadratic curve from `start` to `end` that passes through `through` halfway, which is where
 * a curved edge without bends has its middle point.
 */
export const quadraticControl = (start: Point, through: Point, end: Point): Point => ({ x: 2 * through.x - (start.x + end.x) / 2, y: 2 * through.y - (start.y + end.y) / 2 });

const format = (value: number) => String(Math.round(value * 100) / 100);
const pair = ({ x, y }: Point) => `${format(x)} ${format(y)}`;

/**
 * SVG path data for an edge's points: straight segments, or for a curved edge a smooth curve through every point (one
 * quadratic for three points, Catmull-Rom segments for more).
 */
export function pathData(points: readonly Point[], routing: Routing): string {
  const [first, ...rest] = points;
  if (!first) return "";
  if (routing !== "curved" || points.length < 3) return `M ${pair(first)}${rest.map((point) => ` L ${pair(point)}`).join("")}`;
  if (points.length === 3) return `M ${pair(first)} Q ${pair(quadraticControl(first, points[1]!, points[2]!))} ${pair(points[2]!)}`;
  const segments = points.slice(1).map((end, index) => {
    const start = points[index]!;
    const before = points[index - 1] ?? start;
    const after = points[index + 2] ?? end;
    const out = { x: start.x + (end.x - before.x) / 6, y: start.y + (end.y - before.y) / 6 };
    const into = { x: end.x - (after.x - start.x) / 6, y: end.y - (after.y - start.y) / 6 };
    return ` C ${pair(out)} ${pair(into)} ${pair(end)}`;
  });
  return `M ${pair(first)}${segments.join("")}`;
}

/** The direction an edge arrives at its last point, as a unit vector: the way its arrowhead points. */
export function arrivalDirection(points: readonly Point[], routing: Routing): Point {
  const end = points.at(-1);
  if (!end || points.length < 2) return { x: 1, y: 0 };
  const from = routing === "curved" && points.length === 3 ? quadraticControl(points[0]!, points[1]!, end) : points.at(-2)!;
  const dx = end.x - from.x;
  const dy = end.y - from.y;
  const length = Math.hypot(dx, dy);
  return length === 0 ? { x: 1, y: 0 } : { x: dx / length, y: dy / length };
}

export type ArrowheadShape = { kind: "polygon"; points: Point[] } | { kind: "circle"; center: Point; radius: number };

/**
 * An arrowhead drawn at `tip`, pointing along `direction` (a unit vector), `size` long; null for none. Drawn as plain
 * shapes rather than SVG markers, so it takes each edge's own colour and decoration.
 */
export function arrowheadShape(kind: Arrowhead, tip: Point, direction: Point, size: number): ArrowheadShape | null {
  const back = (distance: number, side = 0): Point => ({
    x: tip.x - direction.x * distance - direction.y * side,
    y: tip.y - direction.y * distance + direction.x * side,
  });
  switch (kind) {
    case "none":
      return null;
    case "arrow":
      return { kind: "polygon", points: [tip, back(size, size * 0.5), back(size * 0.8), back(size, -size * 0.5)] };
    case "diamond":
      return { kind: "polygon", points: [tip, back(size * 0.75, size * 0.45), back(size * 1.5), back(size * 0.75, -size * 0.45)] };
    case "dot":
      return { kind: "circle", center: back(size * 0.4), radius: size * 0.4 };
  }
}

/** How far the line stops short of its end, so it doesn't poke through the arrowhead's tip. */
export function arrowheadInset(kind: Arrowhead, size: number): number {
  return kind === "none" ? 0 : kind === "dot" ? size * 0.4 : size * 0.7;
}

/** The path with its first and last points pulled back along the line by `startInset` and `endInset`. */
export function insetPath(points: readonly Point[], routing: Routing, startInset: number, endInset: number): Point[] {
  if (points.length < 2) return [...points];
  const reversed = [...points].reverse();
  const pulled = (point: Point, direction: Point, by: number) => ({ x: point.x - direction.x * by, y: point.y - direction.y * by });
  const end = pulled(points.at(-1)!, arrivalDirection(points, routing), endInset);
  const start = pulled(points[0]!, arrivalDirection(reversed, routing), startInset);
  return [start, ...points.slice(1, -1), end];
}

/** Everything the canvas draws of an edge between two nodes. */
export interface EdgeGeometry {
  /** The routed points, ends on the nodes' sides. */
  points: Point[];
  /** SVG path data for the line, stopping short of its arrowheads. */
  line: string;
  /** SVG path data along the whole edge, for hit testing. */
  outline: string;
  label: Point;
  startHead: ArrowheadShape | null;
  endHead: ArrowheadShape | null;
}

export function edgeGeometry(edge: BoardEdge, from: Rect, to: Rect, arrowSize: number): EdgeGeometry {
  const points = edgePath(edge, from, to);
  const reversed = [...points].reverse();
  return {
    points,
    line: pathData(insetPath(points, edge.routing, arrowheadInset(edge.arrowStart, arrowSize), arrowheadInset(edge.arrowEnd, arrowSize)), edge.routing),
    outline: pathData(points, edge.routing),
    label: labelAnchor(points),
    startHead: arrowheadShape(edge.arrowStart, points[0]!, arrivalDirection(reversed, edge.routing), arrowSize),
    endHead: arrowheadShape(edge.arrowEnd, points.at(-1)!, arrivalDirection(points, edge.routing), arrowSize),
  };
}
