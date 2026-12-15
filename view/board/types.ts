import type { BoardEdge, BoardNode } from "../../core/model.ts";

/**
 * How a node or edge is marked on top of how it looks: what the agent just touched, and (for a comparison with a git
 * ref) what was added, changed or removed.
 */
export type DecorationTone = "added" | "modified" | "removed" | "touched";

export interface Decoration {
  tone: DecorationTone;
  /** Shown on hover. */
  title?: string;
}

export interface BoardDecorations {
  /** By node or edge id. */
  items?: ReadonlyMap<string, Decoration>;
  /** Nodes and edges that aren't on the board, drawn faintly with their decoration: what a comparison removed. */
  ghosts?: { nodes: readonly BoardNode[]; edges: readonly BoardEdge[] };
}

/** A file card's file, as far as the view has read it. */
export type FileContent = { state: "loading" } | { state: "loaded"; text: string } | { state: "missing"; message: string };

export type FileContentOf = (filePath: string) => FileContent | undefined;

export const TOOLS = ["select", "hand", "box", "container", "sticky", "file", "text", "connect"] as const;
export type Tool = (typeof TOOLS)[number];

/** Where a file card made on the canvas goes, once a file is picked for it. */
export interface FilePlacement {
  at: { x: number; y: number };
  area?: { x: number; y: number; width: number; height: number };
  parentId?: string;
}
