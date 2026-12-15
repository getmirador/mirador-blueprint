import { boundsOf, nodesById, type Rect } from "./geometry.ts";
import { roundCoordinate, type BoardDocument, type BoardNode, type Point } from "./model.ts";

export const LAYOUT_DIRECTIONS = ["right", "down"] as const;
export type LayoutDirection = (typeof LAYOUT_DIRECTIONS)[number];

export interface LayoutOptions {
  /** The container whose own nodes are laid out; none for the nodes outside every container. */
  parentId?: string;
  direction: LayoutDirection;
  /** Between nodes of one layer. */
  gap?: number;
  /** Between layers. */
  layerGap?: number;
}

export interface Layout {
  /** Where each laid-out node's top-left corner goes; what a container holds moves with it. */
  placements: Map<string, Point>;
  layers: number;
  /** The container's new frame when what it holds no longer fits in it. */
  grow?: Rect;
}

const DEFAULT_GAP = 40;
const DEFAULT_LAYER_GAP = 80;
const CONTAINER_PADDING = 40;
const CONTAINER_HEADER = 56;

/** Each laid-out node by the ones its edges lead to, cycles broken where a walk in board order meets them. */
function layersOf(units: readonly BoardNode[], links: ReadonlyMap<string, string[]>): Map<string, number> {
  const state = new Map<string, "visiting" | "done">();
  const finished: string[] = [];
  const forward = new Map<string, string[]>();
  const visit = (id: string) => {
    state.set(id, "visiting");
    for (const next of links.get(id) ?? []) {
      if (state.get(next) === "visiting") continue;
      forward.set(id, [...(forward.get(id) ?? []), next]);
      if (!state.has(next)) visit(next);
    }
    state.set(id, "done");
    finished.push(id);
  };
  for (const { id } of units) if (!state.has(id)) visit(id);
  const layer = new Map(units.map(({ id }) => [id, 0]));
  for (const id of finished.reverse()) for (const next of forward.get(id) ?? []) layer.set(next, Math.max(layer.get(next)!, layer.get(id)! + 1));
  return layer;
}

/**
 * A layered layout of one container's nodes (or the board's outermost ones), following the edges between them in the
 * given direction, starting where they are now. The same board always gives the same layout.
 */
export function layoutPlacements(board: BoardDocument, { parentId, direction, gap = DEFAULT_GAP, layerGap = DEFAULT_LAYER_GAP }: LayoutOptions): Layout {
  const nodes = nodesById(board);
  const units = board.nodes.filter((node) => node.parentId === parentId);
  if (units.length === 0) return { placements: new Map(), layers: 0 };
  const unitIds = new Set(units.map(({ id }) => id));
  const unitOf = (id: string): string | undefined => {
    for (let node = nodes.get(id); node; node = node.parentId === undefined ? undefined : nodes.get(node.parentId)) if (unitIds.has(node.id)) return node.id;
    return undefined;
  };
  const links = new Map<string, string[]>();
  for (const edge of board.edges) {
    const from = unitOf(edge.from.nodeId);
    const to = unitOf(edge.to.nodeId);
    if (from === undefined || to === undefined || from === to || links.get(from)?.includes(to)) continue;
    links.set(from, [...(links.get(from) ?? []), to]);
  }
  const layerOf = layersOf(units, links);
  const layerCount = Math.max(...layerOf.values()) + 1;
  const across = direction === "right" ? (node: BoardNode) => node.y : (node: BoardNode) => node.x;
  const boardOrder = new Map(board.nodes.map(({ id }, index) => [id, index]));
  const slot = new Map<string, number>();
  const layers: BoardNode[][] = [];
  for (let layer = 0; layer < layerCount; layer++) {
    const members = units.filter(({ id }) => layerOf.get(id) === layer);
    const barycenter = (node: BoardNode) => {
      const sources = units.filter(({ id }) => (layerOf.get(id) ?? 0) < layer && links.get(id)?.includes(node.id));
      return sources.length === 0 ? Number.POSITIVE_INFINITY : sources.reduce((sum, { id }) => sum + slot.get(id)!, 0) / sources.length;
    };
    members.sort((one, other) => barycenter(one) - barycenter(other) || across(one) - across(other) || boardOrder.get(one.id)! - boardOrder.get(other.id)!);
    members.forEach(({ id }, index) => slot.set(id, index));
    layers.push(members);
  }
  const along = direction === "right" ? (node: BoardNode) => node.width : (node: BoardNode) => node.height;
  const crossSize = direction === "right" ? (node: BoardNode) => node.height : (node: BoardNode) => node.width;
  const depth = layers.map((members) => Math.max(...members.map(along)));
  const breadth = layers.map((members) => members.reduce((sum, node) => sum + crossSize(node), 0) + gap * (members.length - 1));
  const widest = Math.max(...breadth);
  const container = parentId === undefined ? undefined : nodes.get(parentId);
  const current = boundsOf(units)!;
  const origin = container ? { x: container.x + CONTAINER_PADDING, y: container.y + CONTAINER_HEADER } : { x: current.x, y: current.y };
  const grid = board.snapToGrid && board.gridSize ? board.gridSize : undefined;
  const snapped = (value: number) => roundCoordinate(grid ? Math.round(value / grid) * grid : value);
  const placements = new Map<string, Point>();
  let layerStart = 0;
  layers.forEach((members, layer) => {
    let offset = (widest - breadth[layer]!) / 2;
    for (const node of members) {
      const alongPosition = layerStart + (depth[layer]! - along(node)) / 2;
      const position = direction === "right" ? { x: origin.x + alongPosition, y: origin.y + offset } : { x: origin.x + offset, y: origin.y + alongPosition };
      placements.set(node.id, { x: snapped(position.x), y: snapped(position.y) });
      offset += crossSize(node) + gap;
    }
    layerStart += depth[layer]! + layerGap;
  });
  return { placements, layers: layerCount, grow: container && grownToHold(container, units, placements) };
}

function grownToHold(container: BoardNode, units: readonly BoardNode[], placements: ReadonlyMap<string, Point>): Rect | undefined {
  const placed = units.map((node) => ({ ...node, ...placements.get(node.id)! }));
  const content = boundsOf(placed)!;
  const width = Math.max(container.width, roundCoordinate(content.x + content.width + CONTAINER_PADDING - container.x));
  const height = Math.max(container.height, roundCoordinate(content.y + content.height + CONTAINER_PADDING - container.y));
  return width === container.width && height === container.height ? undefined : { x: container.x, y: container.y, width, height };
}
