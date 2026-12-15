import { edgeLine, nodeLine } from "./describe.ts";
import type { BoardDocument } from "./model.ts";
import { plural } from "./words.ts";

/** The most nodes and edges a selection report lists; the rest are counted. */
export const SELECTION_LISTED = 30;

/**
 * What is selected on the board, for `mirador.select`: each node and edge in the words `app_state` uses for it (id,
 * kind, label, place and size, file and lines, ends), so the agent can act on them by id. Null for nothing.
 */
export function selectionSummary(board: BoardDocument, selected: Iterable<string>): string | null {
  const ids = new Set(selected);
  const nodes = board.nodes.filter(({ id }) => ids.has(id));
  const edges = board.edges.filter(({ id }) => ids.has(id));
  if (nodes.length + edges.length === 0) return null;
  const counted = [...(nodes.length > 0 ? [plural(nodes.length, "node")] : []), ...(edges.length > 0 ? [plural(edges.length, "edge")] : [])].join(" and ");
  const lines = [
    ...nodes.map((node) => `- ${nodeLine(node)}${node.parentId === undefined ? "" : ` (in ${node.parentId})`}`),
    ...edges.map((edge) => `- ${edgeLine(edge)}`),
  ];
  const listed = lines.length > SELECTION_LISTED ? [...lines.slice(0, SELECTION_LISTED), `- … and ${lines.length - SELECTION_LISTED} more`] : lines;
  return [`Selected on the board: ${counted}.`, ...listed].join("\n");
}
