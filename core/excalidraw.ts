import { canonicalBoard, checkReferences, isObject, nodeFieldsOf, readEdge, readNode, type Raw } from "./document.ts";
import { centerOf, containsPoint, isHorizontal, nodesById, paintOrder, sideFacing, sideMidpoint, type Rect, type Side } from "./geometry.ts";
import { slugify, uniqueId } from "./ids.ts";
import {
  DEFAULT_GRID_SIZE,
  DEFAULT_TITLE,
  emptyBoard,
  NODE_KINDS,
  roundCoordinate,
  type Arrowhead,
  type BoardDocument,
  type BoardEdge,
  type BoardNode,
  type Point,
  type Routing,
} from "./model.ts";
import { plural } from "./words.ts";

/**
 * Blueprint boards to and from Excalidraw drawings (`.excalidraw`, version 2).
 *
 * Each element Blueprint exports carries `customData.blueprint`: the node or edge as the board had it, and what the
 * drawing showed of it then (`seen`). On import, whatever the drawing still shows as it was comes back exactly from the
 * board's copy (cylinders, sticky notes, file cards, ports, tags…); whatever was changed in Excalidraw is read from the
 * drawing. Drawings made in Excalidraw itself import from what they show.
 */

export const EXCALIDRAW_SOURCE = "mirador-blueprint";

const STROKE = "#1e1e1e";
const CONTAINER_STROKE = "#868e96";
const TRANSPARENT = "transparent";
const FILL_OF: Partial<Record<BoardNode["kind"], string>> = { sticky: "#ffec99", file: "#f1f3f5" };
const FONT_FAMILY = 2;
const LINE_HEIGHT = 1.25;
const LABEL_FONT_SIZE = 16;
const TEXT_FONT_SIZE = 20;
const EDGE_LABEL_FONT_SIZE = 14;
const STROKE_WIDTH = 2;
const BINDING_GAP = 4;
const SNAP_MARGIN = 24;
const LOOP_REACH = 40;
/** How far a curved edge's middle leaves the straight line, as a share of its length. */
const CURVE_BULGE = 0.15;

type Element = Raw & { id: string; type: string };

/** What a drawing shows of a node or an edge, in the drawing's own values and element ids. */
type Seen = Record<string, unknown>;

interface Snapshot {
  node?: BoardNode;
  edge?: BoardEdge;
  /** The node's place in the board's order, back to front. */
  index?: number;
  seen: Seen;
}

const SHAPE_TYPES = ["rectangle", "ellipse", "diamond"];
const FRAME_TYPES = ["frame", "magicframe"];
const LINEAR_TYPES = ["arrow", "line"];

function hashOf(text: string): number {
  let hash = 0x811c9dc5;
  for (const character of text) hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193);
  return (hash >>> 0) % 2_147_483_647;
}

const labelId = (id: string) => `${id}:label`;

function textSize(text: string, fontSize: number) {
  const lines = text.split("\n");
  return { width: roundCoordinate(Math.max(...lines.map((line) => line.length), 1) * fontSize * 0.55), height: roundCoordinate(lines.length * fontSize * LINE_HEIGHT) };
}

function element(id: string, type: string, rect: Rect, fields: Raw): Element {
  return {
    id,
    type,
    x: roundCoordinate(rect.x),
    y: roundCoordinate(rect.y),
    width: roundCoordinate(rect.width),
    height: roundCoordinate(rect.height),
    angle: 0,
    strokeColor: STROKE,
    backgroundColor: TRANSPARENT,
    fillStyle: "solid",
    strokeWidth: STROKE_WIDTH,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: hashOf(id),
    version: 1,
    versionNonce: hashOf(`${id}#`),
    isDeleted: false,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
    ...fields,
  };
}

function textElement(id: string, text: string, rect: Rect, fields: Raw): Element {
  return element(id, "text", rect, {
    text,
    originalText: text,
    fontSize: LABEL_FONT_SIZE,
    fontFamily: FONT_FAMILY,
    textAlign: "center",
    verticalAlign: "middle",
    containerId: null,
    autoResize: true,
    lineHeight: LINE_HEIGHT,
    ...fields,
  });
}

function lineRange(node: Extract<BoardNode, { kind: "file" }>): string {
  if (node.lineStart === undefined) return "";
  return node.lineEnd !== undefined && node.lineEnd !== node.lineStart ? `:${node.lineStart}-${node.lineEnd}` : `:${node.lineStart}`;
}

/** The words a node shows in a drawing. */
export function displayText(node: BoardNode): string {
  const body = node.body ? `\n\n${node.body}` : "";
  if (node.kind !== "file") return `${node.label}${body}`;
  const where = `${node.filePath}${lineRange(node)}${node.symbol ? ` (${node.symbol})` : ""}`;
  return `${node.label === "" ? "" : `${node.label}\n`}${where}${body}`;
}

function shapeOf(node: BoardNode, nested: boolean): { type: string; roundness: Raw | null } {
  if (node.kind === "container") return nested ? { type: "rectangle", roundness: { type: 3 } } : { type: "frame", roundness: null };
  if (node.kind === "file") return { type: "rectangle", roundness: { type: 3 } };
  if (node.kind !== "box") return { type: "rectangle", roundness: null };
  switch (node.shape) {
    case "rounded":
    case "cylinder":
      return { type: "rectangle", roundness: { type: 3 } };
    case "ellipse":
    case "cloud":
      return { type: "ellipse", roundness: null };
    case "diamond":
      return { type: "diamond", roundness: null };
    default:
      return { type: "rectangle", roundness: null };
  }
}

const EXPORTED_ARROWHEADS: Record<Arrowhead, string | null> = { none: null, arrow: "arrow", dot: "circle", diamond: "diamond" };

function importedArrowhead(value: unknown): Arrowhead {
  if (typeof value !== "string") return "none";
  if (["dot", "circle", "circle_outline"].includes(value)) return "dot";
  if (["diamond", "diamond_outline"].includes(value)) return "diamond";
  return "arrow";
}

/** The points an edge passes through, ends included, as a drawing shows it. */
function edgePath(edge: BoardEdge, from: Rect, to: Rect): Point[] {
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

/** The board as an Excalidraw scene: containers as frames (inner ones as rectangles), arrows bound to what they join. */
export function excalidrawScene(board: BoardDocument): Raw {
  const nodes = nodesById(board);
  const outermost = (node: BoardNode) => {
    let top: BoardNode | undefined;
    for (let parentId = node.parentId; parentId !== undefined; parentId = nodes.get(parentId)?.parentId) top = nodes.get(parentId);
    return top;
  };
  const arrowsAt = new Map<string, string[]>();
  for (const edge of board.edges) {
    for (const nodeId of new Set([edge.from.nodeId, edge.to.nodeId])) arrowsAt.set(nodeId, [...(arrowsAt.get(nodeId) ?? []), edge.id]);
  }
  const elements: Element[] = [];
  const owners: { element: Element; snapshot: Omit<Snapshot, "seen"> }[] = [];
  for (const node of paintOrder(board)) {
    const frameId = outermost(node)?.id ?? null;
    const style = node.style ?? {};
    const text = displayText(node);
    const textColor = style.color ?? STROKE;
    const index = board.nodes.indexOf(node);
    if (node.kind === "text") {
      const shown = textElement(node.id, text, node, { frameId, textAlign: "left", verticalAlign: "top", fontSize: style.fontSize ?? TEXT_FONT_SIZE, strokeColor: textColor, boundElements: arrowsAt.has(node.id) ? arrowsAt.get(node.id)!.map((id) => ({ type: "arrow", id })) : null });
      elements.push(shown);
      owners.push({ element: shown, snapshot: { node, index } });
      continue;
    }
    const nested = node.kind === "container" && node.parentId !== undefined;
    const { type, roundness } = shapeOf(node, nested);
    const labelled = text !== "" && type !== "frame";
    const bound = [...(labelled ? [{ type: "text", id: labelId(node.id) }] : []), ...(arrowsAt.get(node.id) ?? []).map((id) => ({ type: "arrow", id }))];
    const shape = element(node.id, type, node, {
      frameId,
      roundness,
      strokeColor: style.stroke ?? (node.kind === "container" ? CONTAINER_STROKE : STROKE),
      backgroundColor: style.fill ?? FILL_OF[node.kind] ?? TRANSPARENT,
      strokeWidth: node.kind === "container" ? 1 : STROKE_WIDTH,
      strokeStyle: style.dashed ? "dashed" : "solid",
      boundElements: bound.length > 0 ? bound : null,
      ...(type === "frame" ? { name: node.label === "" ? null : node.label } : {}),
    });
    elements.push(shape);
    owners.push({ element: shape, snapshot: { node, index } });
    if (!labelled) continue;
    const fontSize = style.fontSize ?? LABEL_FONT_SIZE;
    const size = textSize(text, fontSize);
    const width = Math.min(size.width, Math.max(node.width - 10, 1));
    const top = node.kind === "container" ? node.y + 8 : node.y + (node.height - size.height) / 2;
    elements.push(
      textElement(labelId(node.id), text, { x: node.x + (node.width - width) / 2, y: top, width, height: size.height }, { frameId, fontSize, strokeColor: textColor, containerId: node.id, verticalAlign: node.kind === "container" ? "top" : "middle" }),
    );
  }
  for (const edge of board.edges) {
    const path = edgePath(edge, nodes.get(edge.from.nodeId)!, nodes.get(edge.to.nodeId)!).map(({ x, y }) => ({ x: roundCoordinate(x), y: roundCoordinate(y) }));
    const start = path[0]!;
    const xs = path.map(({ x }) => x);
    const ys = path.map(({ y }) => y);
    const style = edge.style ?? {};
    const arrow = element(edge.id, "arrow", { x: start.x, y: start.y, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }, {
      strokeColor: style.color ?? STROKE,
      strokeWidth: style.strokeWidth ?? STROKE_WIDTH,
      strokeStyle: style.dashed ? "dashed" : "solid",
      roundness: edge.routing === "curved" ? { type: 2 } : null,
      points: path.map(({ x, y }) => [roundCoordinate(x - start.x), roundCoordinate(y - start.y)]),
      lastCommittedPoint: null,
      startBinding: { elementId: edge.from.nodeId, focus: 0, gap: BINDING_GAP },
      endBinding: { elementId: edge.to.nodeId, focus: 0, gap: BINDING_GAP },
      startArrowhead: EXPORTED_ARROWHEADS[edge.arrowStart],
      endArrowhead: EXPORTED_ARROWHEADS[edge.arrowEnd],
      elbowed: false,
      boundElements: edge.label ? [{ type: "text", id: labelId(edge.id) }] : null,
    });
    elements.push(arrow);
    owners.push({ element: arrow, snapshot: { edge } });
    if (!edge.label) continue;
    const middle = path.length % 2 === 1 ? path[(path.length - 1) / 2]! : { x: (path[path.length / 2 - 1]!.x + path[path.length / 2]!.x) / 2, y: (path[path.length / 2 - 1]!.y + path[path.length / 2]!.y) / 2 };
    const size = textSize(edge.label, EDGE_LABEL_FONT_SIZE);
    elements.push(textElement(labelId(edge.id), edge.label, { x: middle.x - size.width / 2, y: middle.y - size.height / 2, ...size }, { fontSize: EDGE_LABEL_FONT_SIZE, strokeColor: style.color ?? STROKE, containerId: edge.id }));
  }
  const drawing = new Drawing(elements);
  for (const { element: owner, snapshot } of owners) owner.customData = { blueprint: { ...snapshot, seen: drawing.seen(owner) } };
  return {
    type: "excalidraw",
    version: 2,
    source: EXCALIDRAW_SOURCE,
    elements,
    appState: { name: board.title, gridSize: board.gridSize ?? null, viewBackgroundColor: "#ffffff" },
    files: {},
  };
}

/** The board as the text of an `.excalidraw` file; the same board always gives the same text. */
export function exportToExcalidraw(board: BoardDocument): string {
  return `${JSON.stringify(excalidrawScene(board), null, 2)}\n`;
}

const numberOr = (value: unknown, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const rectOf = (item: Raw): Rect => ({ x: numberOr(item.x, 0), y: numberOr(item.y, 0), width: Math.abs(numberOr(item.width, 0)), height: Math.abs(numberOr(item.height, 0)) });
const textOf = (item: Raw | undefined) => (item ? String(item.originalText ?? item.text ?? "") : "");
const same = (one: unknown, other: unknown) => JSON.stringify(one ?? null) === JSON.stringify(other ?? null);
const bindingTarget = (binding: unknown) => (isObject(binding) && typeof binding.elementId === "string" ? binding.elementId : null);

/** A drawing's live elements, with what is bound to what. */
class Drawing {
  readonly byId: Map<string, Element>;
  readonly labelOf = new Map<string, Element>();

  constructor(readonly elements: Element[]) {
    this.byId = new Map(elements.map((item) => [item.id, item]));
    for (const item of elements) {
      if (item.type === "text" && typeof item.containerId === "string" && this.byId.has(item.containerId)) this.labelOf.set(item.containerId, item);
    }
  }

  /** Every point of a line or an arrow, in board coordinates. */
  points(item: Element): Point[] {
    const raw = Array.isArray(item.points) && item.points.length >= 2 ? (item.points as unknown[]) : [[0, 0], [numberOr(item.width, 0), numberOr(item.height, 0)]];
    return raw.map((point) => {
      const [x, y] = Array.isArray(point) ? point : [0, 0];
      return { x: roundCoordinate(numberOr(item.x, 0) + numberOr(x, 0)), y: roundCoordinate(numberOr(item.y, 0) + numberOr(y, 0)) };
    });
  }

  seen(item: Element): Seen {
    const label = this.labelOf.get(item.id);
    if (LINEAR_TYPES.includes(item.type)) {
      return {
        from: bindingTarget(item.startBinding),
        to: bindingTarget(item.endBinding),
        bends: this.points(item).slice(1, -1),
        routing: item.elbowed === true ? "elbow" : item.roundness ? "round" : "sharp",
        label: textOf(label),
        arrowStart: item.startArrowhead ?? null,
        arrowEnd: item.endArrowhead ?? null,
        stroke: item.strokeColor ?? null,
        dashed: item.strokeStyle !== undefined && item.strokeStyle !== "solid",
        strokeWidth: item.strokeWidth ?? null,
      };
    }
    const { x, y, width, height } = rectOf(item);
    const frame = FRAME_TYPES.includes(item.type);
    const textItem = item.type === "text" ? item : label;
    return {
      type: item.type,
      rounded: Boolean(item.roundness),
      x: roundCoordinate(x),
      y: roundCoordinate(y),
      width: roundCoordinate(width),
      height: roundCoordinate(height),
      parent: typeof item.frameId === "string" ? item.frameId : null,
      text: frame ? String(item.name ?? "") : textOf(textItem),
      stroke: item.type === "text" || frame ? null : (item.strokeColor ?? null),
      fill: item.type === "text" || frame ? null : (item.backgroundColor ?? null),
      dashed: item.type !== "text" && item.strokeStyle !== undefined && item.strokeStyle !== "solid",
      color: textItem?.strokeColor ?? null,
      fontSize: textItem?.fontSize ?? null,
    };
  }
}

const COLOR = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,30})$/;
/** Excalidraw's own defaults, now and in older drawings, which a board leaves unset. */
const DRAWN_STROKES = [STROKE, "#000000", "#000"];
const DRAWN_FONT_SIZE = 20;
const colorOr = (value: unknown, unset: readonly string[]) => (typeof value === "string" && COLOR.test(value) && !unset.includes(value.toLowerCase()) ? value : undefined);
const fontSizeOr = (value: unknown) => (typeof value === "number" && value >= 6 && value <= 200 && value !== DRAWN_FONT_SIZE ? roundCoordinate(value) : undefined);

/** A node made only from what the drawing shows. */
function nodeFromSeen(seen: Seen, id: string): Raw {
  const kind = seen.type === "text" ? "text" : FRAME_TYPES.includes(String(seen.type)) ? "container" : "box";
  const shape = seen.type === "ellipse" ? "ellipse" : seen.type === "diamond" ? "diamond" : seen.rounded ? "rounded" : "rect";
  return {
    id,
    kind,
    ...(kind === "box" ? { shape } : {}),
    x: seen.x,
    y: seen.y,
    width: Math.max(Number(seen.width), 1),
    height: Math.max(Number(seen.height), 1),
    label: seen.text,
    style: {
      color: colorOr(seen.color, DRAWN_STROKES),
      fill: colorOr(seen.fill, [TRANSPARENT]),
      stroke: colorOr(seen.stroke, DRAWN_STROKES),
      dashed: seen.dashed === true ? true : undefined,
      fontSize: fontSizeOr(seen.fontSize),
    },
  };
}

const NODE_STYLE_FROM_SEEN: Record<string, string> = { stroke: "stroke", fill: "fill", dashed: "dashed", color: "color", fontSize: "fontSize" };

/** The board's copy of a node, with what was changed in the drawing since it was exported read from the drawing. */
function mergedNode(snapshot: BoardNode, before: Seen, now: Seen, fresh: Raw): Raw {
  const merged: Raw = { ...snapshot, style: { ...snapshot.style } };
  const changed = (field: string) => !same(before[field], now[field]);
  if (changed("type") && (now.type === "text") !== (snapshot.kind === "text")) return fresh;
  for (const field of ["x", "y", "width", "height"]) if (changed(field)) merged[field] = fresh[field];
  if ((changed("type") || changed("rounded")) && snapshot.kind === "box") merged.shape = fresh.shape ?? "rect";
  if (changed("text")) {
    merged.label = fresh.label;
    delete merged.body;
  }
  if (changed("parent")) merged.parentId = now.parent;
  for (const [field, styleField] of Object.entries(NODE_STYLE_FROM_SEEN)) {
    if (changed(field)) (merged.style as Raw)[styleField] = (fresh.style as Raw)[styleField];
  }
  return merged;
}

/** The board's copy Blueprint left on an element it exported; none when the element has none, or a broken one. */
function readSnapshot(item: Element): Snapshot | undefined {
  const custom = isObject(item.customData) ? item.customData.blueprint : undefined;
  if (!isObject(custom) || !isObject(custom.seen)) return undefined;
  const copy = custom.node ?? custom.edge;
  if (!isObject(copy) || (copy === custom.node && !NODE_KINDS.includes(copy.kind as BoardNode["kind"]))) return undefined;
  return custom as unknown as Snapshot;
}

export interface ImportedDrawing {
  title?: string;
  nodes: BoardNode[];
  edges: BoardEdge[];
  gridSize?: number;
  /** What the drawing had that the board can't hold, in words. */
  skipped: string[];
}

function sceneOf(data: unknown): Raw {
  let scene = data;
  if (typeof data === "string") {
    try {
      scene = JSON.parse(data);
    } catch (error) {
      throw new Error(`The Excalidraw drawing isn't valid JSON (${error instanceof Error ? error.message : String(error)}).`);
    }
  }
  if (!isObject(scene) || !Array.isArray(scene.elements)) throw new Error("This isn't an Excalidraw drawing: it needs an \"elements\" list, as a .excalidraw file has.");
  return scene;
}

/**
 * Reads an Excalidraw drawing as nodes and edges, with ids not in `taken`: rectangles, ellipses and diamonds become
 * boxes, frames containers, free text text nodes, and arrows and lines edges between the nodes they are bound to or end
 * at. A text grouped with one shape, inside it, becomes that shape's label.
 */
export function readExcalidraw(data: unknown, taken: ReadonlySet<string>): ImportedDrawing {
  const scene = sceneOf(data);
  const live = (scene.elements as unknown[]).filter((item): item is Element => isObject(item) && typeof item.id === "string" && typeof item.type === "string" && item.isDeleted !== true);
  const drawing = new Drawing(live);
  const skippedTypes = new Map<string, number>();
  const shapes = live.filter((item) => SHAPE_TYPES.includes(item.type) || FRAME_TYPES.includes(item.type));
  for (const item of live) {
    if (![...SHAPE_TYPES, ...FRAME_TYPES, ...LINEAR_TYPES, "text"].includes(item.type)) skippedTypes.set(item.type, (skippedTypes.get(item.type) ?? 0) + 1);
  }
  const groupedLabelOf = new Map<string, Element>();
  for (const text of live.filter((item) => item.type === "text" && !(typeof item.containerId === "string" && drawing.byId.has(item.containerId)))) {
    const group = Array.isArray(text.groupIds) ? text.groupIds[0] : undefined;
    if (typeof group !== "string") continue;
    const partners = shapes.filter((shape) => Array.isArray(shape.groupIds) && shape.groupIds[0] === group && !drawing.labelOf.has(shape.id) && !groupedLabelOf.has(shape.id));
    if (partners.length === 1 && containsPoint(rectOf(partners[0]!), centerOf(rectOf(text)))) groupedLabelOf.set(partners[0]!.id, text);
  }
  const usedAsLabel = new Set([...drawing.labelOf.values(), ...groupedLabelOf.values()].map(({ id }) => id));
  const nodeItems = live.filter((item) => shapes.includes(item) || (item.type === "text" && !usedAsLabel.has(item.id)));
  const seenOf = (item: Element): Seen => {
    const seen = drawing.seen(item);
    const grouped = groupedLabelOf.get(item.id);
    return grouped ? { ...seen, text: textOf(grouped), color: grouped.strokeColor ?? null, fontSize: grouped.fontSize ?? null } : seen;
  };

  const ids = new Set(taken);
  const nodeIdOf = new Map<string, string>();
  const ownId = (item: Element, snapshot: Snapshot | undefined, kept: BoardNode | BoardEdge | undefined) => (snapshot && kept && kept.id === item.id && !ids.has(item.id) ? item.id : undefined);
  for (const item of nodeItems) {
    const snapshot = readSnapshot(item);
    const id = ownId(item, snapshot, snapshot?.node);
    if (id) {
      ids.add(id);
      nodeIdOf.set(item.id, id);
    }
  }
  for (const item of nodeItems) {
    if (nodeIdOf.has(item.id)) continue;
    const kind = item.type === "text" ? "text" : FRAME_TYPES.includes(item.type) ? "container" : "box";
    const id = uniqueId(slugify(String(seenOf(item).text ?? "")) || kind, ids);
    ids.add(id);
    nodeIdOf.set(item.id, id);
  }
  for (const [shapeId, text] of [...drawing.labelOf, ...groupedLabelOf]) if (nodeIdOf.has(shapeId)) nodeIdOf.set(text.id, nodeIdOf.get(shapeId)!);

  const ordered: { node: BoardNode; index: number; order: number }[] = [];
  nodeItems.forEach((item, order) => {
    const id = nodeIdOf.get(item.id)!;
    const seen = seenOf(item);
    const fresh = nodeFromSeen(seen, id);
    const snapshot = readSnapshot(item);
    const raw = snapshot?.node ? mergedNode(snapshot.node, snapshot.seen, seen, fresh) : { ...fresh, parentId: seen.parent };
    const parentId = typeof raw.parentId === "string" ? nodeIdOf.get(raw.parentId) : undefined;
    const allowed = nodeFieldsOf(raw.kind as BoardNode["kind"]);
    const fields = Object.fromEntries(Object.entries({ ...raw, id, parentId }).filter(([field]) => allowed.includes(field)));
    ordered.push({ node: readNode(fields, `The drawing's ${item.type} ${item.id}`), index: snapshot?.node && snapshot.index !== undefined ? snapshot.index : Number.POSITIVE_INFINITY, order });
  });
  ordered.sort((one, other) => one.index - other.index || one.order - other.order);
  const nodes = ordered.map(({ node }) => node);
  const placed = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) if (node.parentId !== undefined && placed.get(node.parentId)?.kind !== "container") delete node.parentId;

  const nearest = (point: Point) => {
    const around = nodes.filter((node) => containsPoint(node, point, SNAP_MARGIN));
    around.sort((one, other) => one.width * one.height - other.width * other.height);
    return around[0]?.id;
  };
  const edges: BoardEdge[] = [];
  let loose = 0;
  for (const item of live.filter(({ type }) => LINEAR_TYPES.includes(type))) {
    const seen = drawing.seen(item);
    const points = drawing.points(item);
    const endOf = (target: unknown, point: Point) => (typeof target === "string" && nodeIdOf.has(target) ? nodeIdOf.get(target) : nearest(point));
    const from = endOf(seen.from, points[0]!);
    const to = endOf(seen.to, points.at(-1)!);
    const bound = typeof seen.from === "string" || typeof seen.to === "string";
    if (from === undefined || to === undefined || (from === to && !bound)) {
      loose++;
      continue;
    }
    const style = { color: colorOr(seen.stroke, DRAWN_STROKES), dashed: seen.dashed === true ? true : undefined, strokeWidth: seen.strokeWidth !== STROKE_WIDTH && typeof seen.strokeWidth === "number" && seen.strokeWidth >= 0.5 && seen.strokeWidth <= 20 ? seen.strokeWidth : undefined };
    const fresh: Raw = {
      from: { nodeId: from },
      to: { nodeId: to },
      label: seen.label,
      routing: seen.routing === "elbow" ? "orthogonal" : seen.routing === "round" && (seen.bends as Point[]).length > 0 ? "curved" : ("straight" satisfies Routing),
      waypoints: seen.bends,
      arrowStart: importedArrowhead(seen.arrowStart),
      arrowEnd: importedArrowhead(seen.arrowEnd),
      style,
    };
    const snapshot = readSnapshot(item);
    const edge: Raw = snapshot?.edge ? mergedEdge(snapshot.edge, snapshot.seen, seen, fresh, nodeIdOf) : fresh;
    const id = ownId(item, snapshot, snapshot?.edge) ?? uniqueId(slugify(`${from}-to-${to}`) || "edge", ids);
    ids.add(id);
    edges.push(readEdge({ ...edge, id }, `The drawing's ${item.type} ${item.id}`));
  }
  const skipped = [...[...skippedTypes].map(([type, count]) => `${count} ${type}`), ...(loose > 0 ? [`${plural(loose, "arrow or line", "arrows or lines")} not attached to any shape`] : [])];
  const appState = isObject(scene.appState) ? scene.appState : {};
  const gridSize = typeof appState.gridSize === "number" && appState.gridSize >= 1 && appState.gridSize <= 500 ? appState.gridSize : undefined;
  const title = typeof appState.name === "string" ? appState.name : undefined;
  return { title, nodes, edges, gridSize, skipped };
}

function mergedEdge(snapshot: BoardEdge, before: Seen, now: Seen, fresh: Raw, nodeIdOf: ReadonlyMap<string, string>): Raw {
  const changed = (field: string) => !same(before[field], now[field]);
  const kept = (end: BoardEdge["from"]) => (nodeIdOf.has(end.nodeId) ? { ...end, nodeId: nodeIdOf.get(end.nodeId)! } : undefined);
  const merged: Raw = { ...snapshot, style: { ...snapshot.style } };
  merged.from = changed("from") ? fresh.from : (kept(snapshot.from) ?? fresh.from);
  merged.to = changed("to") ? fresh.to : (kept(snapshot.to) ?? fresh.to);
  if (changed("label")) merged.label = fresh.label;
  if (changed("routing")) merged.routing = fresh.routing;
  if (changed("bends") || changed("routing")) merged.waypoints = fresh.waypoints;
  if (changed("arrowStart")) merged.arrowStart = fresh.arrowStart;
  if (changed("arrowEnd")) merged.arrowEnd = fresh.arrowEnd;
  for (const [field, styleField] of [["stroke", "color"], ["dashed", "dashed"], ["strokeWidth", "strokeWidth"]] as const) {
    if (changed(field)) (merged.style as Raw)[styleField] = (fresh.style as Raw)[styleField];
  }
  return merged;
}

/** An Excalidraw drawing as a new board. */
export function importFromExcalidraw(jsonText: string): BoardDocument {
  const drawing = readExcalidraw(jsonText, new Set());
  const board: BoardDocument = { ...emptyBoard(drawing.title ?? DEFAULT_TITLE), gridSize: drawing.gridSize ?? DEFAULT_GRID_SIZE, nodes: drawing.nodes, edges: drawing.edges };
  checkReferences(board);
  return canonicalBoard(board);
}
