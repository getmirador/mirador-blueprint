import type { EdgeGeometry, Rect } from "../../core/geometry.ts";
import type { BoardDocument, BoardEdge, BoardNode, Point } from "../../core/model.ts";
import { geometryOf } from "./EdgeView.tsx";
import type { BoardDecorations } from "./types.ts";

/** Where everything is drawn right now: the board as it is, with what a drag or resize shows in place of it. */
export interface SceneLayout {
  rectOf(id: string): Rect | undefined;
  edges: ReadonlyMap<string, EdgeGeometry>;
  ghostEdges: ReadonlyMap<string, EdgeGeometry>;
}

export interface Preview {
  /** Nodes drawn somewhere else than the board has them, by id. */
  rects?: ReadonlyMap<string, Rect>;
  /** Edges drawn with other bends, by id. */
  waypoints?: ReadonlyMap<string, Point[]>;
}

/** An edge's bends move along when both its ends are dragged by the same amount, as move_nodes moves them. */
function carriedWaypoints(edge: BoardEdge, nodes: ReadonlyMap<string, BoardNode>, rects: ReadonlyMap<string, Rect>): Point[] | undefined {
  if (!edge.waypoints) return undefined;
  const from = rects.get(edge.from.nodeId);
  const to = rects.get(edge.to.nodeId);
  const fromNode = nodes.get(edge.from.nodeId);
  const toNode = nodes.get(edge.to.nodeId);
  if (!from || !to || !fromNode || !toNode) return undefined;
  const dx = from.x - fromNode.x;
  const dy = from.y - fromNode.y;
  if (dx !== to.x - toNode.x || dy !== to.y - toNode.y || (dx === 0 && dy === 0)) return undefined;
  return edge.waypoints.map(({ x, y }) => ({ x: x + dx, y: y + dy }));
}

export function layoutScene(board: BoardDocument, preview: Preview = {}, decorations?: BoardDecorations): SceneLayout {
  const nodes = new Map(board.nodes.map((node) => [node.id, node]));
  const rects = preview.rects ?? new Map<string, Rect>();
  const rectOf = (id: string): Rect | undefined => rects.get(id) ?? nodes.get(id);
  const edges = new Map<string, EdgeGeometry>();
  for (const edge of board.edges) {
    const from = rectOf(edge.from.nodeId);
    const to = rectOf(edge.to.nodeId);
    if (!from || !to) continue;
    edges.set(edge.id, geometryOf(edge, from, to, preview.waypoints?.get(edge.id) ?? carriedWaypoints(edge, nodes, rects)));
  }
  const ghostNodes = new Map((decorations?.ghosts?.nodes ?? []).map((node) => [node.id, node]));
  const ghostEdges = new Map<string, EdgeGeometry>();
  for (const edge of decorations?.ghosts?.edges ?? []) {
    const from = rectOf(edge.from.nodeId) ?? ghostNodes.get(edge.from.nodeId);
    const to = rectOf(edge.to.nodeId) ?? ghostNodes.get(edge.to.nodeId);
    if (from && to) ghostEdges.set(edge.id, geometryOf(edge, from, to));
  }
  return { rectOf, edges, ghostEdges };
}
