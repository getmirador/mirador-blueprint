/** The `.board.json` format Blueprint reads and writes, version 1. Every coordinate is in board pixels, absolute (x right, y down). */

export const SCHEMA_VERSION = 1;

export const NODE_KINDS = ["box", "container", "sticky", "file", "text"] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export const BOX_SHAPES = ["rect", "rounded", "diamond", "cylinder", "ellipse", "cloud"] as const;
export type BoxShape = (typeof BOX_SHAPES)[number];

export const PORTS = ["auto", "top", "right", "bottom", "left"] as const;
export type Port = (typeof PORTS)[number];

export const ROUTINGS = ["orthogonal", "curved", "straight"] as const;
export type Routing = (typeof ROUTINGS)[number];

export const ARROWHEADS = ["none", "arrow", "dot", "diamond"] as const;
export type Arrowhead = (typeof ARROWHEADS)[number];

export interface Point {
  x: number;
  y: number;
}

export interface NodeStyle {
  /** The text colour. */
  color?: string;
  fill?: string;
  stroke?: string;
  dashed?: boolean;
  fontSize?: number;
}

export interface EdgeStyle {
  color?: string;
  dashed?: boolean;
  strokeWidth?: number;
}

interface NodeBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  body?: string;
  /** The container this node sits in; containers draw beneath what they hold, and moving one moves its contents. */
  parentId?: string;
  style?: NodeStyle;
  tags?: string[];
}

export interface BoxNode extends NodeBase {
  kind: "box";
  shape: BoxShape;
}

export interface ContainerNode extends NodeBase {
  kind: "container";
}

export interface StickyNode extends NodeBase {
  kind: "sticky";
}

/** A card for a file of the repository, by its path from the workspace's root. */
export interface FileNode extends NodeBase {
  kind: "file";
  filePath: string;
  lineStart?: number;
  lineEnd?: number;
  symbol?: string;
}

export interface TextNode extends NodeBase {
  kind: "text";
}

export type BoardNode = BoxNode | ContainerNode | StickyNode | FileNode | TextNode;

export interface EdgeEnd {
  nodeId: string;
  /** Absent means "auto": the side facing the other end. */
  port?: Exclude<Port, "auto">;
}

export interface BoardEdge {
  id: string;
  from: EdgeEnd;
  to: EdgeEnd;
  label?: string;
  routing: Routing;
  /** Absolute points the edge passes through between its ends. */
  waypoints?: Point[];
  arrowStart: Arrowhead;
  arrowEnd: Arrowhead;
  style?: EdgeStyle;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface BoardDocument {
  schemaVersion: typeof SCHEMA_VERSION;
  title: string;
  gridSize?: number;
  snapToGrid?: boolean;
  viewport?: Viewport;
  /** Back to front: a later node draws above an earlier one (containers always beneath their own contents). */
  nodes: BoardNode[];
  edges: BoardEdge[];
}

/** The order of every field in the file, so that the same board always serializes to the same bytes. */
export const DOCUMENT_KEYS = ["schemaVersion", "title", "gridSize", "snapToGrid", "viewport", "nodes", "edges"] as const;
export const NODE_KEYS = ["id", "kind", "shape", "x", "y", "width", "height", "label", "body", "filePath", "lineStart", "lineEnd", "symbol", "parentId", "style", "tags"] as const;
export const NODE_STYLE_KEYS = ["color", "fill", "stroke", "dashed", "fontSize"] as const;
export const EDGE_KEYS = ["id", "from", "to", "label", "routing", "waypoints", "arrowStart", "arrowEnd", "style"] as const;
export const EDGE_END_KEYS = ["nodeId", "port"] as const;
export const EDGE_STYLE_KEYS = ["color", "dashed", "strokeWidth"] as const;
export const VIEWPORT_KEYS = ["x", "y", "zoom"] as const;

/** The size a node gets when an operation gives none. */
export const DEFAULT_SIZES: Record<NodeKind, { width: number; height: number }> = {
  box: { width: 160, height: 80 },
  container: { width: 480, height: 320 },
  sticky: { width: 180, height: 140 },
  file: { width: 240, height: 96 },
  text: { width: 200, height: 40 },
};

export const DEFAULT_TITLE = "Untitled board";
export const DEFAULT_GRID_SIZE = 20;

export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const ID_RULE = "1 to 64 letters, digits, '-', '_' or '.', starting with a letter or digit";

/** Board coordinates keep two decimals, so files stay readable and undo lands on exactly the same numbers. */
export const roundCoordinate = (value: number) => {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
};

export const emptyBoard = (title = DEFAULT_TITLE): BoardDocument => ({
  schemaVersion: SCHEMA_VERSION,
  title,
  gridSize: DEFAULT_GRID_SIZE,
  snapToGrid: true,
  nodes: [],
  edges: [],
});

export const isContainer = (node: BoardNode): node is ContainerNode => node.kind === "container";
