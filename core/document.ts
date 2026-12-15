import {
  ARROWHEADS,
  BOX_SHAPES,
  DOCUMENT_KEYS,
  EDGE_END_KEYS,
  EDGE_KEYS,
  EDGE_STYLE_KEYS,
  emptyBoard,
  ID_PATTERN,
  ID_RULE,
  NODE_KEYS,
  NODE_KINDS,
  NODE_STYLE_KEYS,
  PORTS,
  roundCoordinate,
  ROUTINGS,
  SCHEMA_VERSION,
  VIEWPORT_KEYS,
  type BoardDocument,
  type BoardEdge,
  type BoardNode,
  type EdgeEnd,
  type EdgeStyle,
  type NodeKind,
  type NodeStyle,
  type Point,
  type Viewport,
} from "./model.ts";

export type Raw = Record<string, unknown>;

export const isObject = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);

const shown = (value: unknown) => (value === undefined ? "nothing" : JSON.stringify(value));

const oneOf = (values: readonly string[]) => values.map((value) => `"${value}"`).join(", ");

const COLOR_PATTERN = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,30})$/;

const COMMON_NODE_KEYS = ["id", "kind", "x", "y", "width", "height", "label", "body", "parentId", "style", "tags"] as const;
const KIND_NODE_KEYS: Record<NodeKind, readonly string[]> = {
  box: ["shape"],
  container: [],
  sticky: [],
  file: ["filePath", "lineStart", "lineEnd", "symbol"],
  text: [],
};

export const nodeFieldsOf = (kind: NodeKind): readonly string[] => [...COMMON_NODE_KEYS, ...KIND_NODE_KEYS[kind]];

export function refuseUnknownKeys(raw: Raw, allowed: readonly string[], where: string) {
  const unknown = Object.keys(raw).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new Error(`${where} has ${unknown.length === 1 ? "a field" : "fields"} Blueprint doesn't know: ${unknown.join(", ")}. Allowed: ${allowed.join(", ")}.`);
  }
}

const unixText = (text: string) => text.replace(/\r\n?/g, "\n");

export function readId(value: unknown, where: string): string {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) throw new Error(`${where} needs an id of ${ID_RULE}; got ${shown(value)}.`);
  return value;
}

export function readCoordinate(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${what} must be a number, got ${shown(value)}.`);
  return roundCoordinate(value);
}

export function readSize(value: unknown, what: string): number {
  const size = readCoordinate(value, what);
  if (size < 1) throw new Error(`${what} must be at least 1, got ${shown(value)}.`);
  return size;
}

function readChoice<T extends string>(value: unknown, choices: readonly T[], what: string): T {
  if (typeof value !== "string" || !(choices as readonly string[]).includes(value)) throw new Error(`${what} must be one of ${oneOf(choices)}; got ${shown(value)}.`);
  return value as T;
}

export function readText(value: unknown, what: string): string {
  if (typeof value !== "string") throw new Error(`${what} must be a string, got ${shown(value)}.`);
  return unixText(value);
}

/** An optional string: empty means absent, so a board has one way to say "none". */
function readOptionalText(value: unknown, what: string): string | undefined {
  if (value === undefined) return undefined;
  const text = readText(value, what);
  return text === "" ? undefined : text;
}

function readColor(value: unknown, what: string): string {
  if (typeof value !== "string" || !COLOR_PATTERN.test(value)) throw new Error(`${what} must be a colour such as "#1e88e5", "#fff" or "teal"; got ${shown(value)}.`);
  return value;
}

export function readBoolean(value: unknown, what: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${what} must be true or false, got ${shown(value)}.`);
  return value;
}

function readNumberIn(value: unknown, min: number, max: number, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new Error(`${what} must be a number from ${min} to ${max}, got ${shown(value)}.`);
  return roundCoordinate(value);
}

function withoutEmpty<T extends object>(value: T): T | undefined {
  const kept = Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined));
  return Object.keys(kept).length === 0 ? undefined : (kept as T);
}

export function readNodeStyle(raw: unknown, where: string): NodeStyle | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw)) throw new Error(`${where}: style must be an object with any of ${NODE_STYLE_KEYS.join(", ")}.`);
  refuseUnknownKeys(raw, NODE_STYLE_KEYS, `${where}: style`);
  return withoutEmpty<NodeStyle>({
    color: raw.color === undefined ? undefined : readColor(raw.color, `${where}: style.color`),
    fill: raw.fill === undefined ? undefined : readColor(raw.fill, `${where}: style.fill`),
    stroke: raw.stroke === undefined ? undefined : readColor(raw.stroke, `${where}: style.stroke`),
    dashed: raw.dashed === undefined ? undefined : readBoolean(raw.dashed, `${where}: style.dashed`),
    fontSize: raw.fontSize === undefined ? undefined : readNumberIn(raw.fontSize, 6, 200, `${where}: style.fontSize`),
  });
}

export function readEdgeStyle(raw: unknown, where: string): EdgeStyle | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw)) throw new Error(`${where}: style must be an object with any of ${EDGE_STYLE_KEYS.join(", ")}.`);
  refuseUnknownKeys(raw, EDGE_STYLE_KEYS, `${where}: style`);
  return withoutEmpty<EdgeStyle>({
    color: raw.color === undefined ? undefined : readColor(raw.color, `${where}: style.color`),
    dashed: raw.dashed === undefined ? undefined : readBoolean(raw.dashed, `${where}: style.dashed`),
    strokeWidth: raw.strokeWidth === undefined ? undefined : readNumberIn(raw.strokeWidth, 0.5, 20, `${where}: style.strokeWidth`),
  });
}

function readTags(raw: unknown, where: string): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.some((tag) => typeof tag !== "string" || tag.trim() === "" || tag.length > 40)) {
    throw new Error(`${where}: tags must be a list of short strings (1 to 40 characters), got ${shown(raw)}.`);
  }
  const tags = [...new Set(raw as string[])];
  return tags.length === 0 ? undefined : tags;
}

function readFilePath(value: unknown, where: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${where} is a file card and needs filePath, the file's path from the workspace's root, e.g. "src/server.ts".`);
  const path = value.replace(/\\/g, "/");
  if (path.startsWith("/") || path.startsWith("~") || /^[A-Za-z]:/.test(path)) throw new Error(`${where}: filePath ${shown(value)} is absolute; give the path from the workspace's root, e.g. "src/server.ts".`);
  if (path.split("/").includes("..")) throw new Error(`${where}: filePath ${shown(value)} leads out of the workspace; give the path from the workspace's root.`);
  return path;
}

function readLine(value: unknown, what: string): number {
  if (!Number.isInteger(value) || (value as number) < 1) throw new Error(`${what} must be a line number (1 or more), got ${shown(value)}.`);
  return value as number;
}

/** Reads one node as the file or an operation gives it, with the defaults for what it may leave out. */
export function readNode(raw: unknown, where: string): BoardNode {
  if (!isObject(raw)) throw new Error(`${where} must be an object with id, kind, x, y, width, height and label.`);
  const id = readId(raw.id, where);
  const named = `${where} ("${id}")`;
  const kind = readChoice(raw.kind, NODE_KINDS, `${named}: kind`);
  refuseUnknownKeys(raw, nodeFieldsOf(kind), named);
  const base = {
    id,
    x: readCoordinate(raw.x, `${named}: x`),
    y: readCoordinate(raw.y, `${named}: y`),
    width: readSize(raw.width, `${named}: width`),
    height: readSize(raw.height, `${named}: height`),
    label: raw.label === undefined ? "" : readText(raw.label, `${named}: label`),
    body: readOptionalText(raw.body, `${named}: body`),
    parentId: raw.parentId === undefined ? undefined : readId(raw.parentId, `${named}: parentId`),
    style: readNodeStyle(raw.style, named),
    tags: readTags(raw.tags, named),
  };
  switch (kind) {
    case "box":
      return { ...base, kind, shape: raw.shape === undefined ? "rect" : readChoice(raw.shape, BOX_SHAPES, `${named}: shape`) };
    case "file": {
      const lineStart = raw.lineStart === undefined ? undefined : readLine(raw.lineStart, `${named}: lineStart`);
      const lineEnd = raw.lineEnd === undefined ? undefined : readLine(raw.lineEnd, `${named}: lineEnd`);
      if (lineEnd !== undefined && lineStart === undefined) throw new Error(`${named}: lineEnd needs lineStart too.`);
      if (lineEnd !== undefined && lineStart !== undefined && lineEnd < lineStart) throw new Error(`${named}: lineEnd (${lineEnd}) comes before lineStart (${lineStart}).`);
      return { ...base, kind, filePath: readFilePath(raw.filePath, named), lineStart, lineEnd, symbol: readOptionalText(raw.symbol, `${named}: symbol`) };
    }
    default:
      return { ...base, kind };
  }
}

/** An edge's end as `"node-id"` or `{ "nodeId": "node-id", "port": "top" }`. */
export function readEdgeEnd(raw: unknown, what: string): EdgeEnd {
  if (typeof raw === "string") return { nodeId: readId(raw, what) };
  if (!isObject(raw)) throw new Error(`${what} must be a node id, or { "nodeId": "...", "port": "auto" | "top" | "right" | "bottom" | "left" }; got ${shown(raw)}.`);
  refuseUnknownKeys(raw, EDGE_END_KEYS, what);
  const nodeId = readId(raw.nodeId, `${what}.nodeId`);
  const port = raw.port === undefined ? "auto" : readChoice(raw.port, PORTS, `${what}.port`);
  return port === "auto" ? { nodeId } : { nodeId, port };
}

export function readWaypoints(raw: unknown, what: string): Point[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new Error(`${what} must be a list of { "x": ..., "y": ... } points.`);
  const points = raw.map((point, index) => {
    if (!isObject(point)) throw new Error(`${what}[${index}] must be { "x": ..., "y": ... }.`);
    refuseUnknownKeys(point, ["x", "y"], `${what}[${index}]`);
    return { x: readCoordinate(point.x, `${what}[${index}].x`), y: readCoordinate(point.y, `${what}[${index}].y`) };
  });
  return points.length === 0 ? undefined : points;
}

/** Reads one edge as the file or an operation gives it, with the defaults for what it may leave out. */
export function readEdge(raw: unknown, where: string): BoardEdge {
  if (!isObject(raw)) throw new Error(`${where} must be an object with id, from and to.`);
  const id = readId(raw.id, where);
  const named = `${where} ("${id}")`;
  refuseUnknownKeys(raw, EDGE_KEYS, named);
  return {
    id,
    from: readEdgeEnd(raw.from, `${named}: from`),
    to: readEdgeEnd(raw.to, `${named}: to`),
    label: readOptionalText(raw.label, `${named}: label`),
    routing: raw.routing === undefined ? "orthogonal" : readChoice(raw.routing, ROUTINGS, `${named}: routing`),
    waypoints: readWaypoints(raw.waypoints, `${named}: waypoints`),
    arrowStart: raw.arrowStart === undefined ? "none" : readChoice(raw.arrowStart, ARROWHEADS, `${named}: arrowStart`),
    arrowEnd: raw.arrowEnd === undefined ? "arrow" : readChoice(raw.arrowEnd, ARROWHEADS, `${named}: arrowEnd`),
    style: readEdgeStyle(raw.style, named),
  };
}

export function readGridSize(value: unknown, what: string): number {
  return readNumberIn(value, 1, 500, what);
}

export function readViewport(raw: unknown, what: string): Viewport {
  if (!isObject(raw)) throw new Error(`${what} must be { "x": ..., "y": ..., "zoom": ... }.`);
  refuseUnknownKeys(raw, VIEWPORT_KEYS, what);
  return { x: readCoordinate(raw.x, `${what}.x`), y: readCoordinate(raw.y, `${what}.y`), zoom: readNumberIn(raw.zoom, 0.05, 20, `${what}.zoom`) };
}

/** Reads a whole board from its JSON value, checking every node, edge and the references between them. */
export function readBoard(raw: unknown, where = "The board"): BoardDocument {
  if (!isObject(raw)) throw new Error(`${where} must be a JSON object with schemaVersion ${SCHEMA_VERSION}, title, nodes and edges.`);
  refuseUnknownKeys(raw, DOCUMENT_KEYS, where);
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    if (typeof raw.schemaVersion === "number" && raw.schemaVersion > SCHEMA_VERSION) {
      throw new Error(`${where} has schemaVersion ${raw.schemaVersion}, written by a newer Blueprint; update the Blueprint plugin to open it.`);
    }
    throw new Error(`${where} needs "schemaVersion": ${SCHEMA_VERSION}; got ${shown(raw.schemaVersion)}.`);
  }
  if (raw.nodes !== undefined && !Array.isArray(raw.nodes)) throw new Error(`${where}: nodes must be a list.`);
  if (raw.edges !== undefined && !Array.isArray(raw.edges)) throw new Error(`${where}: edges must be a list.`);
  const board: BoardDocument = {
    schemaVersion: SCHEMA_VERSION,
    title: raw.title === undefined ? "" : readText(raw.title, `${where}: title`),
    gridSize: raw.gridSize === undefined ? undefined : readGridSize(raw.gridSize, `${where}: gridSize`),
    snapToGrid: raw.snapToGrid === undefined ? undefined : readBoolean(raw.snapToGrid, `${where}: snapToGrid`),
    viewport: raw.viewport === undefined ? undefined : readViewport(raw.viewport, `${where}: viewport`),
    nodes: ((raw.nodes as unknown[] | undefined) ?? []).map((node, index) => readNode(node, `nodes[${index}]`)),
    edges: ((raw.edges as unknown[] | undefined) ?? []).map((edge, index) => readEdge(edge, `edges[${index}]`)),
  };
  checkReferences(board);
  return canonicalBoard(board);
}

/** The ids of the nodes that hold the node, nearest first. */
export function ancestorsOf(nodes: ReadonlyMap<string, BoardNode>, node: BoardNode): string[] {
  const ancestors: string[] = [];
  for (let parentId = node.parentId; parentId !== undefined; parentId = nodes.get(parentId)?.parentId) {
    if (parentId === node.id || ancestors.includes(parentId)) throw new Error(`"${node.id}" would end up inside itself (${[node.id, ...ancestors, parentId].join(" → ")}); a container can't hold its own container.`);
    ancestors.push(parentId);
  }
  return ancestors;
}

/** Throws, naming what is wrong, unless every id is unique and every reference lands on a node that can take it. */
export function checkReferences(board: BoardDocument) {
  const ids = new Set<string>();
  for (const { id } of [...board.nodes, ...board.edges]) {
    if (ids.has(id)) throw new Error(`The id "${id}" is used twice; nodes and edges share one set of ids, so give each its own.`);
    ids.add(id);
  }
  const nodes = new Map(board.nodes.map((node) => [node.id, node]));
  for (const node of board.nodes) {
    if (node.parentId === undefined) continue;
    const parent = nodes.get(node.parentId);
    if (!parent) throw new Error(`Node "${node.id}" has parentId "${node.parentId}", which isn't a node on this board.`);
    if (parent.kind !== "container") throw new Error(`Node "${node.id}" has parentId "${node.parentId}", a ${parent.kind}; only containers hold other nodes.`);
    ancestorsOf(nodes, node);
  }
  for (const edge of board.edges) {
    for (const [side, end] of [["from", edge.from], ["to", edge.to]] as const) {
      if (!nodes.has(end.nodeId)) throw new Error(`Edge "${edge.id}" goes ${side} "${end.nodeId}", which isn't a node on this board.`);
    }
  }
}

function ordered(value: object, keys: readonly string[]): Raw {
  const source = value as Raw;
  return Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));
}

const canonicalNode = (node: BoardNode): BoardNode =>
  ordered(
    {
      ...node,
      style: node.style && withoutEmpty(ordered(node.style, NODE_STYLE_KEYS)),
      tags: node.tags && node.tags.length > 0 ? [...node.tags] : undefined,
    },
    NODE_KEYS,
  ) as unknown as BoardNode;

const canonicalEnd = (end: EdgeEnd): EdgeEnd => ordered(end, EDGE_END_KEYS) as unknown as EdgeEnd;

const canonicalEdge = (edge: BoardEdge): BoardEdge =>
  ordered(
    {
      ...edge,
      from: canonicalEnd(edge.from),
      to: canonicalEnd(edge.to),
      waypoints: edge.waypoints && edge.waypoints.length > 0 ? edge.waypoints.map(({ x, y }) => ({ x, y })) : undefined,
      style: edge.style && withoutEmpty(ordered(edge.style, EDGE_STYLE_KEYS)),
    },
    EDGE_KEYS,
  ) as unknown as BoardEdge;

/** The board with every object's fields in the file's order and nothing empty, as serialize writes it. */
export function canonicalBoard(board: BoardDocument): BoardDocument {
  return ordered(
    {
      ...board,
      viewport: board.viewport && ordered(board.viewport, VIEWPORT_KEYS),
      nodes: board.nodes.map(canonicalNode),
      edges: board.edges.map(canonicalEdge),
    },
    DOCUMENT_KEYS,
  ) as unknown as BoardDocument;
}

const INLINE_WIDTH = 100;

/**
 * JSON with two-space indents where every node and edge takes its own lines and their small parts (style, ends,
 * waypoints, tags) stay on one line, so a change to a board is a change to the lines of what changed.
 */
function pretty(value: unknown, indent: string, mayInline: (path: string[]) => boolean, path: string[]): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const entries: [string, unknown][] = Array.isArray(value) ? value.map((item, index) => [String(index), item]) : Object.entries(value);
  const open = Array.isArray(value) ? "[" : "{";
  const close = Array.isArray(value) ? "]" : "}";
  if (entries.length === 0) return `${open}${close}`;
  const label = (key: string) => (Array.isArray(value) ? "" : `${JSON.stringify(key)}: `);
  if (mayInline(path)) {
    const inline = entries.map(([key, item]) => `${label(key)}${pretty(item, "", () => true, [...path, key])}`).join(", ");
    const spaced = Array.isArray(value) ? `[${inline}]` : `{ ${inline} }`;
    if (indent.length + spaced.length <= INLINE_WIDTH) return spaced;
  }
  const inner = `${indent}  `;
  const lines = entries.map(([key, item]) => `${inner}${label(key)}${pretty(item, inner, mayInline, [...path, key])}`);
  return `${open}\n${lines.join(",\n")}\n${indent}${close}`;
}

/** The root, its nodes and edges lists, and each node and edge are written over several lines. */
const isInlineable = (path: string[]) => !(path.length === 0 || (path.length <= 2 && (path[0] === "nodes" || path[0] === "edges")));

export function serializeBoard(board: BoardDocument): string {
  return `${pretty(canonicalBoard(board), "", isInlineable, [])}\n`;
}

/** Reads a `.board.json` file. An empty file is an empty board, so a file made with `touch` opens. */
export function parseBoard(text: string): BoardDocument {
  const body = text.replace(/^\uFEFF/, "");
  if (body.trim() === "") return emptyBoard();
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch (error) {
    throw new Error(`This .board.json isn't valid JSON (${error instanceof Error ? error.message : String(error)}); fix the file, or restore it from git.`);
  }
  return readBoard(raw);
}
