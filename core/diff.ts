import type { BoardDecorations, Decoration } from "../view/board/types.ts";
import { DEFAULT_GRID_SIZE, type BoardDocument, type BoardEdge, type BoardNode, type EdgeEnd, type EdgeStyle, type NodeStyle, type Point } from "./model.ts";
import { capitalized, edgeWords, kindWord, nodeWords, quoted } from "./words.ts";

export type ChangeStatus = "added" | "modified" | "removed";

/** One node or edge that differs from the baseline. */
export interface ItemChange {
  id: string;
  target: "node" | "edge";
  status: ChangeStatus;
  /** What it is called in a list: a node's label, an edge's label or its ends; its id when it has none. */
  name: string;
  /** What it is, for the agent: `cylinder “Postgres” (pg)`, `edge api → pg “SQL” (api-pg)`. */
  words: string;
  /** What changed, in words: "Moved, label changed: “Orders” → “Orders v2”"; "Added" or "Removed" for the others. */
  summary: string;
  /** A modified node that was only moved or resized. */
  layoutOnly: boolean;
}

/** How a board differs from what it was at a baseline (a git ref), by the ids of its nodes and edges. */
export interface BoardDiff {
  /** The board wasn't there at the baseline: everything on it is added. */
  isNewFile: boolean;
  /** The board's nodes, then its edges, in the board's order, then the removed ones in the baseline's. */
  changes: ItemChange[];
  /** What the baseline had that the board doesn't, to draw as ghosts. */
  removedNodes: BoardNode[];
  removedEdges: BoardEdge[];
  /** The board's own settings that changed: its title, grid size, snapping. */
  meta: string[];
}

export interface DiffCounts {
  added: number;
  modified: number;
  removed: number;
  /** Of the modified, those that were only moved or resized. */
  layoutOnly: number;
}

const same = <T>(one: T | undefined, other: T | undefined) => one === other;

const textOrNone = (text: string | undefined) => (text === undefined || text === "" ? "none" : quoted(text));

const lineSpan = (node: { lineStart?: number; lineEnd?: number }) =>
  node.lineStart === undefined ? "all" : node.lineEnd === undefined || node.lineEnd === node.lineStart ? `${node.lineStart}` : `${node.lineStart}–${node.lineEnd}`;

const containerName = (board: BoardDocument, id: string | undefined) => {
  if (id === undefined) return "top level";
  const container = board.nodes.find((node) => node.id === id);
  return container && container.label !== "" ? quoted(container.label) : id;
};

function styleChanges(before: NodeStyle & EdgeStyle = {}, after: NodeStyle & EdgeStyle = {}): string[] {
  const changes: string[] = [];
  if (!same(before.fill, after.fill)) changes.push("fill changed");
  if (!same(before.stroke, after.stroke)) changes.push("outline colour changed");
  if (!same(before.color, after.color)) changes.push("colour changed");
  if ((before.dashed ?? false) !== (after.dashed ?? false)) changes.push(after.dashed ? "dashed" : "solid");
  if (!same(before.fontSize, after.fontSize)) changes.push(`font size ${before.fontSize ?? "default"} → ${after.fontSize ?? "default"}`);
  if (!same(before.strokeWidth, after.strokeWidth)) changes.push(`line width ${before.strokeWidth ?? "default"} → ${after.strokeWidth ?? "default"}`);
  return changes;
}

function tagChanges(before: string[] = [], after: string[] = []): string[] {
  const gained = after.filter((tag) => !before.includes(tag)).map((tag) => `+${tag}`);
  const lost = before.filter((tag) => !after.includes(tag)).map((tag) => `−${tag}`);
  if (gained.length + lost.length > 0) return [`tags ${[...gained, ...lost].join(" ")}`];
  return before.join("\n") === after.join("\n") ? [] : ["tags reordered"];
}

/** What changed about a node, layout first: [layout, other]. */
function nodeChanges(before: BoardNode, after: BoardNode, beforeBoard: BoardDocument, afterBoard: BoardDocument): { layout: string[]; other: string[] } {
  const layout: string[] = [];
  if (before.x !== after.x || before.y !== after.y) layout.push("moved");
  if (before.width !== after.width || before.height !== after.height) layout.push("resized");
  const other: string[] = [];
  if (before.kind !== after.kind) other.push(`kind: ${kindWord(before)} → ${kindWord(after)}`);
  else if (before.kind === "box" && after.kind === "box" && before.shape !== after.shape) other.push(`shape: ${before.shape} → ${after.shape}`);
  if (before.label !== after.label) other.push(`label changed: ${quoted(before.label)} → ${quoted(after.label)}`);
  if (!same(before.body, after.body)) other.push(before.body === undefined ? "body added" : after.body === undefined ? "body removed" : "body changed");
  if (before.kind === "file" && after.kind === "file") {
    if (before.filePath !== after.filePath) other.push(`file: ${before.filePath} → ${after.filePath}`);
    if (!same(before.lineStart, after.lineStart) || !same(before.lineEnd, after.lineEnd)) other.push(`file lines ${lineSpan(before)} → ${lineSpan(after)}`);
    if (!same(before.symbol, after.symbol)) other.push(`symbol: ${before.symbol ?? "none"} → ${after.symbol ?? "none"}`);
  }
  if (!same(before.parentId, after.parentId)) other.push(`container: ${containerName(beforeBoard, before.parentId)} → ${containerName(afterBoard, after.parentId)}`);
  other.push(...styleChanges(before.style, after.style), ...tagChanges(before.tags, after.tags));
  return { layout, other };
}

const nodeLabel = (board: BoardDocument, id: string) => {
  const node = board.nodes.find((candidate) => candidate.id === id);
  return node && node.label !== "" ? quoted(node.label) : id;
};

const sameWaypoints = (one: Point[] = [], other: Point[] = []) => one.length === other.length && one.every((point, index) => point.x === other[index]!.x && point.y === other[index]!.y);

function endChanges(side: "start" | "end", before: EdgeEnd, after: EdgeEnd, beforeBoard: BoardDocument, afterBoard: BoardDocument): string[] {
  const changes: string[] = [];
  if (before.nodeId !== after.nodeId) changes.push(`${side}: ${nodeLabel(beforeBoard, before.nodeId)} → ${nodeLabel(afterBoard, after.nodeId)}`);
  if (!same(before.port, after.port)) changes.push(`${side} port: ${before.port ?? "auto"} → ${after.port ?? "auto"}`);
  return changes;
}

function edgeChanges(before: BoardEdge, after: BoardEdge, beforeBoard: BoardDocument, afterBoard: BoardDocument): string[] {
  const changes = [...endChanges("start", before.from, after.from, beforeBoard, afterBoard), ...endChanges("end", before.to, after.to, beforeBoard, afterBoard)];
  if (!same(before.label, after.label)) changes.push(`label: ${textOrNone(before.label)} → ${textOrNone(after.label)}`);
  if (before.routing !== after.routing) changes.push(`routing: ${before.routing} → ${after.routing}`);
  if (!sameWaypoints(before.waypoints, after.waypoints)) {
    const [was, now] = [before.waypoints?.length ?? 0, after.waypoints?.length ?? 0];
    changes.push(was === now ? "bends moved" : `bends: ${was} → ${now}`);
  }
  if (before.arrowStart !== after.arrowStart) changes.push(`start arrow: ${before.arrowStart} → ${after.arrowStart}`);
  if (before.arrowEnd !== after.arrowEnd) changes.push(`end arrow: ${before.arrowEnd} → ${after.arrowEnd}`);
  changes.push(...styleChanges(before.style, after.style));
  return changes;
}

function metaChanges(before: BoardDocument, after: BoardDocument): string[] {
  const changes: string[] = [];
  if (before.title !== after.title) changes.push(`title: ${quoted(before.title)} → ${quoted(after.title)}`);
  const [gridBefore, gridAfter] = [before.gridSize ?? DEFAULT_GRID_SIZE, after.gridSize ?? DEFAULT_GRID_SIZE];
  if (gridBefore !== gridAfter) changes.push(`grid size: ${gridBefore} → ${gridAfter}`);
  if ((before.snapToGrid ?? false) !== (after.snapToGrid ?? false)) changes.push(after.snapToGrid ? "snap to grid turned on" : "snap to grid turned off");
  return changes;
}

const nodeListName = (node: BoardNode) => (node.label === "" ? node.id : node.label);

function edgeListName(edge: BoardEdge, board: BoardDocument): string {
  if (edge.label) return edge.label;
  const end = (id: string) => {
    const node = board.nodes.find((candidate) => candidate.id === id);
    return node && node.label !== "" ? node.label : id;
  };
  return `${end(edge.from.nodeId)} → ${end(edge.to.nodeId)}`;
}

const summaryOf = (changes: string[]) => capitalized(changes.join(", "));

const nodeChange = (node: BoardNode, status: ChangeStatus, summary: string, layoutOnly = false): ItemChange => ({
  id: node.id,
  target: "node",
  status,
  name: nodeListName(node),
  words: nodeWords(node),
  summary,
  layoutOnly,
});

const edgeChange = (edge: BoardEdge, board: BoardDocument, status: ChangeStatus, summary: string): ItemChange => ({
  id: edge.id,
  target: "edge",
  status,
  name: edgeListName(edge, board),
  words: `edge ${edgeWords(edge)}`,
  summary,
  layoutOnly: false,
});

/**
 * How `after` differs from `before`, its baseline, matched by id: what was added, removed or changed, and in words what
 * changed. A null baseline is a board that wasn't there: all of it is added. The viewport and the drawing order of
 * nodes don't count: they are how the board is looked at, not what it says.
 */
export function diffBoards(before: BoardDocument | null, after: BoardDocument): BoardDiff {
  const base = before ?? { ...after, nodes: [], edges: [] };
  const beforeNodes = new Map(base.nodes.map((node) => [node.id, node]));
  const beforeEdges = new Map(base.edges.map((edge) => [edge.id, edge]));
  const afterIds = new Set([...after.nodes, ...after.edges].map(({ id }) => id));
  const changes: ItemChange[] = [];
  for (const node of after.nodes) {
    const was = beforeNodes.get(node.id);
    if (!was) {
      changes.push(nodeChange(node, "added", "Added"));
      continue;
    }
    const { layout, other } = nodeChanges(was, node, base, after);
    if (layout.length + other.length > 0) changes.push(nodeChange(node, "modified", summaryOf([...layout, ...other]), other.length === 0));
  }
  for (const edge of after.edges) {
    const was = beforeEdges.get(edge.id);
    if (!was) {
      changes.push(edgeChange(edge, after, "added", "Added"));
      continue;
    }
    const differences = edgeChanges(was, edge, base, after);
    if (differences.length > 0) changes.push(edgeChange(edge, after, "modified", summaryOf(differences)));
  }
  const removedNodes = base.nodes.filter(({ id }) => !afterIds.has(id));
  const removedEdges = base.edges.filter(({ id }) => !afterIds.has(id));
  changes.push(...removedNodes.map((node) => nodeChange(node, "removed", "Removed")), ...removedEdges.map((edge) => edgeChange(edge, base, "removed", "Removed")));
  return { isNewFile: before === null, changes, removedNodes, removedEdges, meta: before === null ? [] : metaChanges(before, after) };
}

export function diffCounts(diff: BoardDiff): DiffCounts {
  const counts: DiffCounts = { added: 0, modified: 0, removed: 0, layoutOnly: 0 };
  for (const change of diff.changes) {
    counts[change.status]++;
    if (change.layoutOnly) counts.layoutOnly++;
  }
  return counts;
}

export const hasChanges = (diff: BoardDiff) => diff.isNewFile || diff.changes.length > 0 || diff.meta.length > 0;

/** "+2 added, ~1 modified, −1 removed", "No changes vs HEAD" or "New board (not at HEAD)". */
export function diffSummary(diff: BoardDiff, ref: string): string {
  if (diff.isNewFile) return `New board (not at ${ref})`;
  if (!hasChanges(diff)) return `No changes vs ${ref}`;
  const { added, modified, removed } = diffCounts(diff);
  const parts = [added > 0 ? `+${added} added` : "", modified > 0 ? `~${modified} modified` : "", removed > 0 ? `−${removed} removed` : ""].filter(Boolean);
  return [...parts, ...diff.meta].join(", ");
}

const AGENT_NOTE = "Just changed by the agent";

export interface DiffDecorationOptions {
  /** The baseline's name, for the tooltips: "Added since HEAD". */
  ref?: string;
  /** Draws what was removed as ghosts; on by default. */
  showRemoved?: boolean;
}

/**
 * The canvas's marks for a comparison (a tone and a tooltip on each added, changed and removed node or edge, and the
 * removed ones as ghosts) with what the agent just touched on top. What the agent touched takes the agent's tone while
 * it is highlighted and keeps the comparison's words in its tooltip; a ghost stays a ghost. Without a comparison, only
 * the agent's marks.
 */
export function diffDecorations(diff: BoardDiff | null, touched?: { ids: readonly string[] } | null, { ref, showRemoved = true }: DiffDecorationOptions = {}): BoardDecorations | undefined {
  if (!diff) return touched ? { items: new Map(touched.ids.map((id) => [id, { tone: "touched", title: AGENT_NOTE }])) } : undefined;
  const since = ref ? ` since ${ref}` : "";
  const items = new Map<string, Decoration>();
  for (const change of diff.changes) {
    if (change.status === "removed" && !showRemoved) continue;
    const title = change.status === "added" ? `Added${since}` : change.status === "removed" ? `Removed${since}` : `Changed${since}: ${change.summary}`;
    items.set(change.id, { tone: change.status, title });
  }
  for (const id of touched?.ids ?? []) {
    const marked = items.get(id);
    if (marked?.tone === "removed") continue;
    items.set(id, { tone: "touched", title: marked ? `${AGENT_NOTE}. ${marked.title}` : AGENT_NOTE });
  }
  return { items, ghosts: showRemoved ? { nodes: diff.removedNodes, edges: diff.removedEdges } : undefined };
}

const MAX_DESCRIBED = 40;

/** The comparison in words, for the agent: the summary, then a line for each change. */
export function describeDiff(diff: BoardDiff, ref: string, file?: string): string {
  const verbs: Record<ChangeStatus, string> = { added: "Added", modified: "Changed", removed: "Removed" };
  const lines = diff.changes.slice(0, MAX_DESCRIBED).map((change) => `- ${verbs[change.status]} ${change.words}${change.status === "modified" ? `: ${change.summary}` : ""}`);
  if (diff.changes.length > MAX_DESCRIBED) lines.push(`- …and ${diff.changes.length - MAX_DESCRIBED} more`);
  return [`${file ?? "The board"} compared with ${ref}: ${diffSummary(diff, ref)}.`, ...lines].join("\n");
}
