import type { BoardEdge, BoardNode } from "./model.ts";

/** The first line of a text, cut to `length` characters, in curly quotes. */
export function quoted(text: string, length = 40): string {
  const line = text.split("\n")[0] ?? "";
  const cut = line.length > length ? `${line.slice(0, length - 1)}…` : line;
  return `“${cut}${line !== text && cut === line ? " …" : ""}”`;
}

export function kindWord(node: BoardNode): string {
  switch (node.kind) {
    case "box":
      return { rect: "box", rounded: "rounded box", diamond: "diamond", cylinder: "cylinder", ellipse: "ellipse", cloud: "cloud" }[node.shape];
    case "sticky":
      return "sticky note";
    case "file":
      return "file card";
    default:
      return node.kind;
  }
}

/** `cylinder “Postgres” (pg)`, or `box b-1` for a node without a label. */
export const nodeWords = (node: BoardNode) => (node.label === "" ? `${kindWord(node)} ${node.id}` : `${kindWord(node)} ${quoted(node.label)} (${node.id})`);

/** `“Postgres” (pg)`, or `pg` for a node without a label. */
export const nodeName = (node: BoardNode) => (node.label === "" ? node.id : `${quoted(node.label)} (${node.id})`);

export const edgeWords = (edge: BoardEdge) => `${edge.from.nodeId} → ${edge.to.nodeId}${edge.label ? ` ${quoted(edge.label)}` : ""} (${edge.id})`;

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "a", "a and b", "a, b and c". */
export function listed(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
