import { ancestorsOf } from "./document.ts";
import { containsPoint, containsRect, depthOf, descendantsOf, edgePath, nodesById, paintOrder, type Rect } from "./geometry.ts";
import { slugify, uniqueId } from "./ids.ts";
import { roundCoordinate, type BoardDocument, type BoardNode, type Point } from "./model.ts";

/** The smallest a node can be resized to on the canvas. */
export const MIN_NODE_SIZE = 20;

/** `value` on the grid when snapping is on; otherwise as it is, to two decimals. */
export const snap = (value: number, grid: number | undefined, enabled: boolean | undefined) =>
  roundCoordinate(enabled && grid ? Math.round(value / grid) * grid : value);

/** The selected nodes that move by themselves: those inside a selected container move with it. */
export function movingRoots(board: BoardDocument, ids: Iterable<string>): BoardNode[] {
  const selected = new Set(ids);
  const nodes = nodesById(board);
  return board.nodes.filter((node) => selected.has(node.id) && !ancestorsOf(nodes, node).some((id) => selected.has(id)));
}

/**
 * How far a drag moves the selection, snapped so that the first node dragged lands on the grid: every node keeps its
 * place relative to the others.
 */
export function snappedDelta(board: BoardDocument, lead: BoardNode, dx: number, dy: number): Point {
  return {
    x: roundCoordinate(snap(lead.x + dx, board.gridSize, board.snapToGrid) - lead.x),
    y: roundCoordinate(snap(lead.y + dy, board.gridSize, board.snapToGrid) - lead.y),
  };
}

/** Where every node a drag moves is shown while it moves: the dragged nodes and everything inside dragged containers. */
export function movedPositions(board: BoardDocument, ids: Iterable<string>, delta: Point): Map<string, Point> {
  const moved = new Map<string, Point>();
  for (const root of movingRoots(board, ids)) {
    for (const node of [root, ...descendantsOf(board, root.id)]) moved.set(node.id, { x: roundCoordinate(node.x + delta.x), y: roundCoordinate(node.y + delta.y) });
  }
  return moved;
}

/** The `move_nodes` operation for a drag, naming only the nodes that move by themselves; null when nothing moves. */
export function moveOperation(board: BoardDocument, ids: Iterable<string>, delta: Point) {
  if (delta.x === 0 && delta.y === 0) return null;
  const positions = movingRoots(board, ids).map(({ id, x, y }) => ({ id, x: roundCoordinate(x + delta.x), y: roundCoordinate(y + delta.y) }));
  return positions.length === 0 ? null : { op: "move_nodes", positions };
}

/**
 * The `move_nodes` operation for an arrow-key nudge. It moves by a distance, not to places, so nudges sent faster than
 * the board comes back (a held key) add up instead of each starting from the same stale positions.
 */
export function nudgeOperation(board: BoardDocument, ids: Iterable<string>, delta: Point) {
  if (delta.x === 0 && delta.y === 0) return null;
  const roots = movingRoots(board, ids).map(({ id }) => id);
  return roots.length === 0 ? null : { op: "move_nodes", ids: roots, dx: delta.x, dy: delta.y };
}

/**
 * The container a drag drops nodes into: the innermost one under the pointer that isn't being dragged itself, nor
 * inside what is dragged; undefined for the board.
 */
export function dropTarget(board: BoardDocument, dragged: Iterable<string>, pointer: Point): string | undefined {
  const nodes = nodesById(board);
  const moving = new Set(movingRoots(board, dragged).map(({ id }) => id));
  const candidates = board.nodes.filter(
    (node) => node.kind === "container" && !moving.has(node.id) && !ancestorsOf(nodes, node).some((id) => moving.has(id)) && containsPoint(node, pointer),
  );
  candidates.sort((one, other) => depthOf(nodes, other) - depthOf(nodes, one) || board.nodes.indexOf(other) - board.nodes.indexOf(one));
  return candidates[0]?.id;
}

/** The `set_parent` operations that put the dragged nodes into `target`, for those not in it already. */
export function reparentOperations(board: BoardDocument, dragged: Iterable<string>, target: string | undefined) {
  const changing = movingRoots(board, dragged).filter((node) => node.parentId !== target);
  return changing.length === 0 ? [] : [{ op: "set_parent", ids: changing.map(({ id }) => id), parentId: target ?? null }];
}

export type Handle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/** Where a resize handle sits on a rectangle. */
export function handlePoint({ x, y, width, height }: Rect, handle: Handle): Point {
  const px = handle.includes("w") ? x : handle.includes("e") ? x + width : x + width / 2;
  const py = handle.includes("n") ? y : handle.includes("s") ? y + height : y + height / 2;
  return { x: px, y: py };
}

/**
 * The rectangle after dragging one of its handles by (dx, dy): the edges the handle holds move, snapped to the grid,
 * and never closer than MIN_NODE_SIZE to the opposite edge.
 */
export function resizedRect(rect: Rect, handle: Handle, dx: number, dy: number, grid: number | undefined, snapping: boolean | undefined): Rect {
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.width;
  let bottom = rect.y + rect.height;
  if (handle.includes("w")) left = Math.min(snap(left + dx, grid, snapping), right - MIN_NODE_SIZE);
  if (handle.includes("e")) right = Math.max(snap(right + dx, grid, snapping), left + MIN_NODE_SIZE);
  if (handle.includes("n")) top = Math.min(snap(top + dy, grid, snapping), bottom - MIN_NODE_SIZE);
  if (handle.includes("s")) bottom = Math.max(snap(bottom + dy, grid, snapping), top + MIN_NODE_SIZE);
  return { x: roundCoordinate(left), y: roundCoordinate(top), width: roundCoordinate(right - left), height: roundCoordinate(bottom - top) };
}

/** The `resize_node` operation for a resize, null when the node stays as it was. */
export function resizeOperation(node: BoardNode, to: Rect) {
  if (to.x === node.x && to.y === node.y && to.width === node.width && to.height === node.height) return null;
  return { op: "resize_node", id: node.id, x: to.x, y: to.y, width: to.width, height: to.height };
}

/** The rectangle between two points, whichever way they were dragged. */
export const rectBetween = (one: Point, other: Point): Rect => ({
  x: Math.min(one.x, other.x),
  y: Math.min(one.y, other.y),
  width: Math.abs(other.x - one.x),
  height: Math.abs(other.y - one.y),
});

/** What a marquee selects: the nodes wholly inside it, and the edges whose every point is. */
export function marqueeSelection(board: BoardDocument, area: Rect): string[] {
  const nodes = nodesById(board);
  const insideNodes = board.nodes.filter((node) => containsRect(area, node)).map(({ id }) => id);
  const insideEdges = board.edges
    .filter((edge) => edgePath(edge, nodes.get(edge.from.nodeId)!, nodes.get(edge.to.nodeId)!).every((point) => containsPoint(area, point)))
    .map(({ id }) => id);
  return [...insideNodes, ...insideEdges];
}

/** Nodes, then edges, that a deletion takes: edges attached to a deleted node go with it, so they aren't named twice. */
export function deleteOperation(board: BoardDocument, ids: Iterable<string>) {
  const selected = new Set(ids);
  const nodeIds = board.nodes.filter(({ id }) => selected.has(id)).map(({ id }) => id);
  const goingNodes = new Set(nodeIds);
  const edgeIds = board.edges.filter(({ id, from, to }) => selected.has(id) && !goingNodes.has(from.nodeId) && !goingNodes.has(to.nodeId)).map(({ id }) => id);
  const ops = [...(edgeIds.length > 0 ? [{ op: "delete_edges", ids: edgeIds }] : []), ...(nodeIds.length > 0 ? [{ op: "delete_nodes", ids: nodeIds }] : [])];
  if (ops.length === 0) return null;
  return ops.length === 1 ? ops[0]! : { op: "batch", ops };
}

/** The container that would hold the nodes: around them all, with room for its label. */
export function groupingRect(nodes: readonly Rect[], grid: number | undefined): Rect | null {
  if (nodes.length === 0) return null;
  const padding = 40;
  const header = 56;
  const left = Math.min(...nodes.map(({ x }) => x)) - padding;
  const top = Math.min(...nodes.map(({ y }) => y)) - header;
  const right = Math.max(...nodes.map(({ x, width }) => x + width)) + padding;
  const bottom = Math.max(...nodes.map(({ y, height }) => y + height)) + padding;
  const step = grid ?? 1;
  const x = Math.floor(left / step) * step;
  const y = Math.floor(top / step) * step;
  return { x, y, width: Math.ceil((right - x) / step) * step, height: Math.ceil((bottom - y) / step) * step };
}

/** What a node made on the canvas is called until the user names it. */
export const NEW_LABELS: Record<BoardNode["kind"], string> = { box: "Box", container: "Group", sticky: "Note", file: "", text: "Text" };

export interface NewNode {
  kind: BoardNode["kind"];
  shape?: string;
  filePath?: string;
  label?: string;
  /** The rectangle dragged out for it; without one, the node gets its default size centred on `at`. */
  area?: Rect;
}

/** The `add_node` operation for a node made on the canvas, with an id made from its label that no node or edge has yet. */
export function addNodeOperation(board: BoardDocument, made: NewNode, at: Point, defaults: { width: number; height: number }, taken: ReadonlySet<string>) {
  const label = made.label ?? NEW_LABELS[made.kind];
  const base = slugify(label) || made.kind;
  const id = uniqueId(base, taken);
  const grid = board.gridSize;
  const snapping = board.snapToGrid;
  const size = made.area && made.area.width >= MIN_NODE_SIZE && made.area.height >= MIN_NODE_SIZE ? made.area : null;
  const x = size ? snap(size.x, grid, snapping) : snap(at.x - defaults.width / 2, grid, snapping);
  const y = size ? snap(size.y, grid, snapping) : snap(at.y - defaults.height / 2, grid, snapping);
  return {
    op: "add_node",
    id,
    kind: made.kind,
    ...(made.kind === "box" ? { shape: made.shape ?? "rect" } : {}),
    ...(made.kind === "file" ? { filePath: made.filePath ?? "" } : {}),
    label,
    x,
    y,
    ...(size ? { width: Math.max(MIN_NODE_SIZE, snap(size.x + size.width, grid, snapping) - x), height: Math.max(MIN_NODE_SIZE, snap(size.y + size.height, grid, snapping) - y) } : {}),
  };
}

/** The `add_edge` operation for an arrow drawn from one node to another, its id made from its ends. */
export function addEdgeOperation(from: string, to: string, taken: ReadonlySet<string>) {
  return { op: "add_edge", id: uniqueId(slugify(`${from}-to-${to}`) || "edge", taken), from, to };
}

/** The node drawn topmost at a point, containers included (by their whole area); `except` and what it holds are skipped. */
export function nodeAtPoint(board: BoardDocument, point: Point, except?: string): BoardNode | undefined {
  const nodes = nodesById(board);
  const painted = paintOrder(board).filter((node) => node.id !== except && !(except !== undefined && ancestorsOf(nodes, node).includes(except)));
  return painted.reverse().find((node) => containsPoint(node, point));
}
