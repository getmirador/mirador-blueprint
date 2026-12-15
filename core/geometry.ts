import { isContainer, type BoardDocument, type BoardNode, type Point, type Port } from "./model.ts";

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
