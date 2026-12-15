import { childrenByParent, containsRect, overlapsRect } from "./geometry.ts";
import type { BoardDocument, BoardEdge, BoardNode, EdgeEnd } from "./model.ts";
import { OPERATION_NAMES } from "./ops.ts";
import { kindWord, plural, quoted } from "./words.ts";

/** The most warnings describe lists; a board with more has bigger problems than a list shows. */
const WARNINGS_LISTED = 10;

const KIND_ORDER: BoardNode["kind"][] = ["container", "box", "sticky", "file", "text"];
const KIND_COUNTED: Record<BoardNode["kind"], [string, string]> = {
  container: ["container", "containers"],
  box: ["box", "boxes"],
  sticky: ["sticky note", "sticky notes"],
  file: ["file card", "file cards"],
  text: ["text", "texts"],
};

export const CONVENTIONS = "Coordinates are board pixels: x grows right, y grows down, and a node's x,y is its top-left corner. Nodes are listed back to front; a container's nodes are indented under it.";

export const OPERATIONS_LINE = `Operations: ${OPERATION_NAMES.join(", ")}. Apply one at a time, or several as one undoable step with batch; the guide shows each with an example.`;

function counts(board: BoardDocument): string {
  const kinds = KIND_ORDER.map((kind) => [kind, board.nodes.filter((node) => node.kind === kind).length] as const).filter(([, count]) => count > 0);
  const byKind = kinds.map(([kind, count]) => plural(count, ...KIND_COUNTED[kind]));
  return `${plural(board.nodes.length, "node")}${byKind.length > 0 ? ` (${byKind.join(", ")})` : ""}, ${plural(board.edges.length, "edge")}`;
}

function settings(board: BoardDocument): string {
  const grid = board.gridSize === undefined ? "no grid" : `grid ${board.gridSize} px`;
  return `${grid}, snapping ${board.snapToGrid ? "on" : "off"}`;
}

function styleWords(style: BoardNode["style"]): string[] {
  if (!style) return [];
  return [
    ...(style.fill ? [`fill ${style.fill}`] : []),
    ...(style.stroke ? [`stroke ${style.stroke}`] : []),
    ...(style.dashed ? ["dashed"] : []),
    ...(style.color ? [`text ${style.color}`] : []),
    ...(style.fontSize ? [`font ${style.fontSize}`] : []),
  ];
}

export function nodeLine(node: BoardNode): string {
  const label = node.label === "" ? "(no label)" : quoted(node.label, 60);
  const location = node.kind === "file" ? ` ${node.filePath}${node.lineStart === undefined ? "" : `:${node.lineStart}${node.lineEnd !== undefined && node.lineEnd !== node.lineStart ? `-${node.lineEnd}` : ""}`}${node.symbol ? ` (${node.symbol})` : ""}` : "";
  const extras = [
    ...styleWords(node.style),
    ...(node.tags ?? []).map((tag) => `#${tag}`),
    ...(node.body ? [`body ${quoted(node.body, 60)}`] : []),
  ];
  return `${node.id} ${kindWord(node)} ${label}${location} @(${node.x},${node.y}) ${node.width}×${node.height}${extras.length > 0 ? `; ${extras.join(", ")}` : ""}`;
}

const endWords = ({ nodeId, port }: EdgeEnd) => (port ? `${nodeId}.${port}` : nodeId);

export function edgeLine(edge: BoardEdge): string {
  const details = [
    edge.routing,
    ...(edge.arrowStart !== "none" ? [`start ${edge.arrowStart}`] : []),
    ...(edge.arrowEnd !== "arrow" ? [`end ${edge.arrowEnd}`] : []),
    ...(edge.style?.dashed ? ["dashed"] : []),
    ...(edge.style?.color ? [`color ${edge.style.color}`] : []),
    ...(edge.style?.strokeWidth ? [`width ${edge.style.strokeWidth}`] : []),
    ...(edge.waypoints ? [`via ${edge.waypoints.map(({ x, y }) => `(${x},${y})`).join(" ")}`] : []),
  ];
  return `${edge.id}: ${endWords(edge.from)} → ${endWords(edge.to)}${edge.label ? ` ${quoted(edge.label, 60)}` : ""} [${details.join(", ")}]`;
}

/** What would make the board hard to read: nodes over one another, and nodes outside the container that holds them. */
function warnings(board: BoardDocument): string[] {
  const found: string[] = [];
  const nodes = new Map(board.nodes.map((node) => [node.id, node]));
  for (const node of board.nodes) {
    const parent = node.parentId === undefined ? undefined : nodes.get(node.parentId);
    if (parent && !containsRect(parent, node)) found.push(`${node.id} is in container ${parent.id} but reaches outside it; move it inside, or resize ${parent.id}.`);
  }
  for (const siblings of childrenByParent(board).values()) {
    siblings.forEach((node, index) => {
      for (const other of siblings.slice(index + 1)) if (overlapsRect(node, other)) found.push(`${node.id} and ${other.id} overlap.`);
    });
  }
  if (found.length <= WARNINGS_LISTED) return found;
  return [...found.slice(0, WARNINGS_LISTED), `… and ${found.length - WARNINGS_LISTED} more.`];
}

/** The board in words, for the agent: its nodes as a tree of containers, its edges, and what looks wrong. */
export function describeBoard(board: BoardDocument): string {
  const title = board.title === "" ? "Untitled board" : quoted(board.title, 80);
  const head = `Board ${title}: ${counts(board)}; ${settings(board)}.`;
  if (board.nodes.length === 0) return [head, "The board is empty.", CONVENTIONS, OPERATIONS_LINE].join("\n\n");
  const children = childrenByParent(board);
  const lines: string[] = [];
  const list = (parentId: string | undefined, depth: number) => {
    for (const node of children.get(parentId) ?? []) {
      lines.push(`${"  ".repeat(depth)}- ${nodeLine(node)}`);
      list(node.id, depth + 1);
    }
  };
  list(undefined, 0);
  const sections = [head, CONVENTIONS, `Nodes:\n${lines.join("\n")}`];
  if (board.edges.length > 0) sections.push(`Edges:\n${board.edges.map((edge) => `- ${edgeLine(edge)}`).join("\n")}`);
  const problems = warnings(board);
  if (problems.length > 0) sections.push(`Warnings:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  sections.push(OPERATIONS_LINE);
  return sections.join("\n\n");
}
