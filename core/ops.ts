import {
  ancestorsOf,
  canonicalBoard,
  checkReferences,
  isObject,
  nodeFieldsOf,
  readBoard,
  readBoolean,
  readCoordinate,
  readEdge,
  readEdgeEnd,
  readGridSize,
  readId,
  readNode,
  readSize,
  readText,
  readViewport,
  refuseUnknownKeys,
  type Raw,
} from "./document.ts";
import { readExcalidraw } from "./excalidraw.ts";
import { nodesById } from "./geometry.ts";
import { slugify, takenIds, uniqueId } from "./ids.ts";
import { layoutPlacements, LAYOUT_DIRECTIONS } from "./layout.ts";
import { DEFAULT_SIZES, NODE_KINDS, roundCoordinate, type BoardDocument, type BoardEdge, type BoardNode, type NodeKind, type Point } from "./model.ts";
import { capitalized, edgeWords, listed, nodeName, nodeWords, plural, quoted } from "./words.ts";

export type Operation = Raw & { op: string };

export interface Applied {
  document: BoardDocument;
  inverse: Operation;
  summary: string;
  touched: string[];
}

type Handler = (board: BoardDocument, op: Raw) => Applied;

/** Every node and edge keeps its fields in the file's order, so applying and undoing land on the same bytes. */
function finished(board: BoardDocument): BoardDocument {
  checkReferences(board);
  return canonicalBoard(board);
}

function allowOnly(op: Raw, keys: readonly string[], name: string) {
  refuseUnknownKeys(op, ["op", ...keys], name);
}

function nodeList(board: BoardDocument): string {
  if (board.nodes.length === 0) return "the board has no nodes yet";
  const ids = board.nodes.slice(0, 20).map(({ id }) => id);
  return `its nodes: ${ids.join(", ")}${board.nodes.length > 20 ? ", … (app_state lists them all)" : ""}`;
}

function nodeAt(board: BoardDocument, id: string, where: string): { node: BoardNode; index: number } {
  const index = board.nodes.findIndex((node) => node.id === id);
  if (index === -1) {
    const edge = board.edges.find((candidate) => candidate.id === id);
    if (edge) throw new Error(`${where}: "${id}" is an edge, not a node; use the edge operations for it.`);
    throw new Error(`${where}: there is no node "${id}" on this board; ${nodeList(board)}.`);
  }
  return { node: board.nodes[index]!, index };
}

function edgeAt(board: BoardDocument, id: string, where: string): { edge: BoardEdge; index: number } {
  const index = board.edges.findIndex((edge) => edge.id === id);
  if (index === -1) {
    if (board.nodes.some((node) => node.id === id)) throw new Error(`${where}: "${id}" is a node, not an edge; use the node operations for it.`);
    const ids = board.edges.slice(0, 20).map((edge) => edge.id);
    throw new Error(`${where}: there is no edge "${id}" on this board; ${ids.length === 0 ? "it has no edges yet" : `its edges: ${ids.join(", ")}${board.edges.length > 20 ? ", …" : ""}`}.`);
  }
  return { edge: board.edges[index]!, index };
}

function readIds(raw: unknown, what: string): string[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error(`${what} must be a list of one or more ids, e.g. ["api-gw", "pg"].`);
  return [...new Set(raw.map((id, index) => readId(id, `${what}[${index}]`)))];
}

function readIndex(raw: unknown, length: number, what: string): number {
  if (raw === undefined) return length;
  if (!Number.isInteger(raw) || (raw as number) < 0 || (raw as number) > length) throw new Error(`${what} must be a whole number from 0 to ${length}, got ${JSON.stringify(raw)}.`);
  return raw as number;
}

function describeId(board: BoardDocument, id: string): string {
  const node = board.nodes.find((candidate) => candidate.id === id);
  if (node) return `the ${nodeWords(node)}`;
  const edge = board.edges.find((candidate) => candidate.id === id);
  return edge ? `the edge ${edgeWords(edge)}` : `"${id}"`;
}

/** A list of inverses as one operation: the operation itself when there is one, else a batch. */
function together(ops: Operation[]): Operation {
  const flat = ops.flatMap((op) => (op.op === "batch" ? (op.ops as Operation[]) : [op]));
  return flat.length === 1 ? flat[0]! : { op: "batch", ops: flat };
}

/** The nodes grouped by the parent they should get, in board order, as set_parent operations. */
function setParents(board: BoardDocument, parents: ReadonlyMap<string, string | undefined>): Operation[] {
  const groups = new Map<string | null, string[]>();
  for (const node of board.nodes) {
    if (!parents.has(node.id)) continue;
    const parentId = parents.get(node.id) ?? null;
    groups.set(parentId, [...(groups.get(parentId) ?? []), node.id]);
  }
  return [...groups].map(([parentId, ids]) => ({ op: "set_parent", ids, parentId }));
}

const setMeta: Handler = (board, op) => {
  const fields = ["title", "gridSize", "snapToGrid", "viewport"] as const;
  allowOnly(op, fields, "set_meta");
  const given = fields.filter((field) => op[field] !== undefined);
  if (given.length === 0) throw new Error("set_meta needs at least one of title, gridSize, snapToGrid or viewport; null removes gridSize, snapToGrid or viewport.");
  const next: BoardDocument = { ...board };
  const inverse: Operation = { op: "set_meta" };
  const said: string[] = [];
  for (const field of given) inverse[field] = board[field] ?? null;
  if (op.title !== undefined) {
    next.title = readText(op.title, "set_meta: title");
    said.push(`renamed the board ${quoted(next.title, 60)}`);
  }
  if (op.gridSize !== undefined) {
    next.gridSize = op.gridSize === null ? undefined : readGridSize(op.gridSize, "set_meta: gridSize");
    said.push(next.gridSize === undefined ? "removed the grid size" : `set the grid to ${next.gridSize} px`);
  }
  if (op.snapToGrid !== undefined) {
    next.snapToGrid = op.snapToGrid === null ? undefined : readBoolean(op.snapToGrid, "set_meta: snapToGrid");
    said.push(next.snapToGrid ? "turned snapping on" : "turned snapping off");
  }
  if (op.viewport !== undefined) {
    next.viewport = op.viewport === null ? undefined : readViewport(op.viewport, "set_meta: viewport");
    said.push(next.viewport === undefined ? "forgot the view" : "kept the view");
  }
  return { document: finished(next), inverse, summary: capitalized(listed(said)), touched: [] };
};

const addNode: Handler = (board, op) => {
  const { op: _, index, ...fields } = op;
  const kind = (fields.kind ?? "box") as NodeKind;
  if (!NODE_KINDS.includes(kind)) throw new Error(`add_node: kind must be one of ${NODE_KINDS.join(", ")}; got ${JSON.stringify(fields.kind)}.`);
  const taken = takenIds(board);
  const label = typeof fields.label === "string" ? fields.label : "";
  const id = fields.id ?? uniqueId(slugify(label) || kind, taken);
  const node = readNode({ ...DEFAULT_SIZES[kind], ...fields, kind, id }, "add_node");
  if (taken.has(node.id)) throw new Error(`add_node: the id "${node.id}" is taken by ${describeId(board, node.id)}; give the new node another id.`);
  if (node.parentId !== undefined) {
    const { node: parent } = nodeAt(board, node.parentId, `add_node ("${node.id}"): parentId`);
    if (parent.kind !== "container") throw new Error(`add_node ("${node.id}"): parentId "${parent.id}" is a ${parent.kind}; only containers hold other nodes.`);
  }
  const at = readIndex(index, board.nodes.length, `add_node ("${node.id}"): index`);
  const nodes = [...board.nodes.slice(0, at), node, ...board.nodes.slice(at)];
  return { document: finished({ ...board, nodes }), inverse: { op: "delete_nodes", ids: [node.id] }, summary: `Added ${nodeWords(node)}`, touched: [node.id] };
};

const FIXED_NODE_FIELDS: Record<string, string> = {
  id: "an id stays; add a new node and delete this one",
  kind: "a kind stays; add a new node and delete this one",
  x: "use move_nodes",
  y: "use move_nodes",
  width: "use resize_node",
  height: "use resize_node",
  parentId: "use set_parent",
};
const REQUIRED_NODE_FIELDS = ["label", "shape", "filePath"];

const updateNode: Handler = (board, op) => {
  const id = readId(op.id, "update_node");
  const { node, index } = nodeAt(board, id, "update_node");
  const { op: _, id: __, ...changes } = op;
  const where = `update_node ("${id}")`;
  for (const field of Object.keys(changes)) if (FIXED_NODE_FIELDS[field]) throw new Error(`${where} can't change ${field}: ${FIXED_NODE_FIELDS[field]}.`);
  const changeable = nodeFieldsOf(node.kind).filter((field) => !FIXED_NODE_FIELDS[field]);
  refuseUnknownKeys(changes, changeable, `${where}, a ${node.kind},`);
  if (Object.keys(changes).length === 0) throw new Error(`${where} needs a field to change: ${changeable.join(", ")}.`);
  const merged: Raw = { ...node };
  const inverse: Operation = { op: "update_node", id };
  for (const [field, value] of Object.entries(changes)) {
    if (value === null && REQUIRED_NODE_FIELDS.includes(field)) throw new Error(`${where}: ${field} can't be removed, only changed.`);
    if (field === "style" && isObject(value)) {
      const style: Raw = { ...node.style };
      const before: Raw = {};
      for (const [key, part] of Object.entries(value)) {
        before[key] = (node.style as Raw | undefined)?.[key] ?? null;
        style[key] = part === null ? undefined : part;
      }
      merged.style = style;
      inverse.style = before;
      continue;
    }
    inverse[field] = (node as unknown as Raw)[field] ?? null;
    merged[field] = value === null ? undefined : value;
  }
  const next = readNode(merged, "update_node");
  const nodes = board.nodes.map((candidate, at) => (at === index ? next : candidate));
  return { document: finished({ ...board, nodes }), inverse, summary: `Changed the ${listed(Object.keys(changes))} of ${nodeWords(next)}`, touched: [id] };
};

/**
 * Puts the placed nodes where given; every other node inside a placed container moves with its nearest placed
 * container, and the bends of an edge move along when both its ends moved by the same amount.
 */
function moveTo(board: BoardDocument, placed: ReadonlyMap<string, Point>) {
  const nodes = nodesById(board);
  const moved = new Map<string, Point>();
  for (const node of board.nodes) {
    const own = placed.get(node.id);
    if (own) {
      moved.set(node.id, own);
      continue;
    }
    for (let parentId = node.parentId; parentId !== undefined; parentId = nodes.get(parentId)?.parentId) {
      const anchor = placed.get(parentId);
      if (!anchor) continue;
      const parent = nodes.get(parentId)!;
      moved.set(node.id, { x: roundCoordinate(node.x + anchor.x - parent.x), y: roundCoordinate(node.y + anchor.y - parent.y) });
      break;
    }
  }
  const shiftOf = (id: string) => {
    const to = moved.get(id);
    const node = nodes.get(id)!;
    return to ? { dx: roundCoordinate(to.x - node.x), dy: roundCoordinate(to.y - node.y) } : { dx: 0, dy: 0 };
  };
  const shiftedEdges: string[] = [];
  const edges = board.edges.map((edge) => {
    const from = shiftOf(edge.from.nodeId);
    const to = shiftOf(edge.to.nodeId);
    if (!edge.waypoints || from.dx !== to.dx || from.dy !== to.dy || (from.dx === 0 && from.dy === 0)) return edge;
    shiftedEdges.push(edge.id);
    return { ...edge, waypoints: edge.waypoints.map(({ x, y }) => ({ x: roundCoordinate(x + from.dx), y: roundCoordinate(y + from.dy) })) };
  });
  const before = board.nodes.filter((node) => moved.has(node.id)).map(({ id, x, y }) => ({ id, x, y }));
  const document = { ...board, nodes: board.nodes.map((node) => (moved.has(node.id) ? { ...node, ...moved.get(node.id)! } : node)), edges };
  const displaced = new Set([...moved.keys()].filter((id) => shiftOf(id).dx !== 0 || shiftOf(id).dy !== 0));
  return {
    document,
    inverse: { op: "move_nodes", positions: before } as Operation,
    carried: moved.size - placed.size,
    displaced,
    shiftedEdges: new Set(shiftedEdges),
    touched: [...moved.keys(), ...shiftedEdges],
  };
}

const moveNodes: Handler = (board, op) => {
  allowOnly(op, ["ids", "dx", "dy", "positions"], "move_nodes");
  const placed = new Map<string, Point>();
  if (op.positions !== undefined) {
    if (op.ids !== undefined || op.dx !== undefined || op.dy !== undefined) throw new Error('move_nodes takes either "ids" with "dx" and "dy", or "positions", not both.');
    if (!Array.isArray(op.positions) || op.positions.length === 0) throw new Error('move_nodes: positions must be a list of { "id": ..., "x": ..., "y": ... }.');
    op.positions.forEach((raw, index) => {
      const what = `move_nodes: positions[${index}]`;
      if (!isObject(raw)) throw new Error(`${what} must be { "id": ..., "x": ..., "y": ... }.`);
      refuseUnknownKeys(raw, ["id", "x", "y"], what);
      const id = readId(raw.id, what);
      nodeAt(board, id, what);
      if (placed.has(id)) throw new Error(`${what}: "${id}" is placed twice.`);
      placed.set(id, { x: readCoordinate(raw.x, `${what}.x`), y: readCoordinate(raw.y, `${what}.y`) });
    });
  } else {
    const ids = readIds(op.ids, "move_nodes: ids");
    if (op.dx === undefined && op.dy === undefined) throw new Error('move_nodes needs "dx" and/or "dy", how far to move the nodes, or "positions" for where to put each.');
    const dx = op.dx === undefined ? 0 : readCoordinate(op.dx, "move_nodes: dx");
    const dy = op.dy === undefined ? 0 : readCoordinate(op.dy, "move_nodes: dy");
    for (const id of ids) {
      const { node } = nodeAt(board, id, "move_nodes");
      placed.set(id, { x: roundCoordinate(node.x + dx), y: roundCoordinate(node.y + dy) });
    }
  }
  const { document, inverse, carried, touched } = moveTo(board, placed);
  const what = placed.size === 1 ? nodeWords(nodeAt(board, [...placed.keys()][0]!, "move_nodes").node) : plural(placed.size, "node");
  return { document: finished(document), inverse, summary: `Moved ${what}${carried > 0 ? ` with the ${plural(carried, "node")} inside` : ""}`, touched };
};

const resizeNode: Handler = (board, op) => {
  allowOnly(op, ["id", "width", "height", "x", "y"], "resize_node");
  const id = readId(op.id, "resize_node");
  const { node, index } = nodeAt(board, id, "resize_node");
  if (op.width === undefined && op.height === undefined && op.x === undefined && op.y === undefined) throw new Error("resize_node needs width and/or height (and x, y to move the top-left corner too).");
  const where = `resize_node ("${id}")`;
  const next = {
    ...node,
    x: op.x === undefined ? node.x : readCoordinate(op.x, `${where}: x`),
    y: op.y === undefined ? node.y : readCoordinate(op.y, `${where}: y`),
    width: op.width === undefined ? node.width : readSize(op.width, `${where}: width`),
    height: op.height === undefined ? node.height : readSize(op.height, `${where}: height`),
  };
  const nodes = board.nodes.map((candidate, at) => (at === index ? next : candidate));
  return {
    document: finished({ ...board, nodes }),
    inverse: { op: "resize_node", id, x: node.x, y: node.y, width: node.width, height: node.height },
    summary: `Resized ${nodeWords(node)} to ${next.width}×${next.height}`,
    touched: [id],
  };
};

const deleteNodes: Handler = (board, op) => {
  allowOnly(op, ["ids"], "delete_nodes");
  const ids = readIds(op.ids, "delete_nodes: ids");
  for (const id of ids) nodeAt(board, id, "delete_nodes");
  const deleted = new Set(ids);
  const nodes = nodesById(board);
  const survivingParent = (node: BoardNode) => {
    let parentId = node.parentId;
    while (parentId !== undefined && deleted.has(parentId)) parentId = nodes.get(parentId)?.parentId;
    return parentId;
  };
  const parentsToRestore = new Map<string, string | undefined>();
  const restoreNodes: Operation[] = [];
  const kept: BoardNode[] = [];
  const rehomed: string[] = [];
  board.nodes.forEach((node, index) => {
    if (deleted.has(node.id)) {
      const parentGoesToo = node.parentId !== undefined && deleted.has(node.parentId);
      if (parentGoesToo) parentsToRestore.set(node.id, node.parentId);
      const { parentId: _, ...withoutParent } = node;
      restoreNodes.push({ op: "add_node", ...(parentGoesToo ? withoutParent : node), index });
    } else if (node.parentId !== undefined && deleted.has(node.parentId)) {
      parentsToRestore.set(node.id, node.parentId);
      rehomed.push(node.id);
      kept.push({ ...node, parentId: survivingParent(node) });
    } else kept.push(node);
  });
  const restoreEdges: Operation[] = [];
  const edges = board.edges.filter((edge, index) => {
    const goes = deleted.has(edge.from.nodeId) || deleted.has(edge.to.nodeId);
    if (goes) restoreEdges.push({ op: "add_edge", ...edge, index });
    return !goes;
  });
  const gone = board.nodes.filter((node) => deleted.has(node.id));
  const what = gone.length === 1 ? nodeWords(gone[0]!) : plural(gone.length, "node");
  const edgesSaid = restoreEdges.length > 0 ? ` and ${plural(restoreEdges.length, "edge")} to ${gone.length === 1 ? "it" : "them"}` : "";
  const rehomedSaid = rehomed.length > 0 ? `; ${plural(rehomed.length, "node")} inside moved up a level` : "";
  return {
    document: finished({ ...board, nodes: kept, edges }),
    inverse: together([...restoreNodes, ...restoreEdges, ...setParents(board, parentsToRestore)]),
    summary: `Deleted ${what}${edgesSaid}${rehomedSaid}`,
    touched: rehomed,
  };
};

const setParent: Handler = (board, op) => {
  allowOnly(op, ["ids", "parentId"], "set_parent");
  const ids = readIds(op.ids, "set_parent: ids");
  if (op.parentId === undefined) throw new Error("set_parent needs parentId: a container's id, or null to take the nodes out of their containers.");
  const parentId = op.parentId === null ? undefined : readId(op.parentId, "set_parent: parentId");
  const nodes = nodesById(board);
  for (const id of ids) nodeAt(board, id, "set_parent");
  if (parentId !== undefined) {
    const { node: parent } = nodeAt(board, parentId, "set_parent: parentId");
    if (parent.kind !== "container") throw new Error(`set_parent: "${parentId}" is a ${parent.kind}; only containers hold other nodes.`);
    for (const id of ids) {
      if (id === parentId) throw new Error(`set_parent: "${id}" can't go inside itself.`);
      const chain = ancestorsOf(nodes, parent);
      if (chain.includes(id)) throw new Error(`set_parent: "${parentId}" is inside "${id}" (${[parentId, ...chain.slice(0, chain.indexOf(id) + 1)].join(" → ")}), so "${id}" can't go inside "${parentId}".`);
    }
  }
  const previous = new Map(ids.filter((id) => nodes.get(id)!.parentId !== parentId).map((id) => [id, nodes.get(id)!.parentId]));
  const moving = new Set(ids);
  const next = board.nodes.map((node) => (moving.has(node.id) ? { ...node, parentId } : node));
  const what = ids.length === 1 ? nodeWords(nodes.get(ids[0]!)!) : plural(ids.length, "node");
  return {
    document: finished({ ...board, nodes: next }),
    inverse: previous.size === 0 ? { op: "set_parent", ids, parentId: parentId ?? null } : together(setParents(board, previous)),
    summary: parentId === undefined ? `Took ${what} out of ${ids.length === 1 ? "its container" : "their containers"}` : `Put ${what} into ${nodeName(nodes.get(parentId)!)}`,
    touched: parentId === undefined ? ids : [...ids, parentId],
  };
};

const REORDER_PLACES = ["front", "back", "forward", "backward"] as const;

const reorderNode: Handler = (board, op) => {
  allowOnly(op, ["id", "to"], "reorder_node");
  const id = readId(op.id, "reorder_node");
  const { node, index } = nodeAt(board, id, "reorder_node");
  const last = board.nodes.length - 1;
  const to = op.to;
  let target: number;
  if (to === "front") target = last;
  else if (to === "back") target = 0;
  else if (to === "forward") target = Math.min(index + 1, last);
  else if (to === "backward") target = Math.max(index - 1, 0);
  else if (Number.isInteger(to) && (to as number) >= 0 && (to as number) <= last) target = to as number;
  else throw new Error(`reorder_node: to must be one of ${REORDER_PLACES.map((place) => `"${place}"`).join(", ")} or a position from 0 (back) to ${last} (front); got ${JSON.stringify(to)}.`);
  const without = board.nodes.filter((_, at) => at !== index);
  const nodes = [...without.slice(0, target), node, ...without.slice(target)];
  const said = target === last ? "to the front" : target === 0 ? "to the back" : `to position ${target} of ${last}`;
  return { document: finished({ ...board, nodes }), inverse: { op: "reorder_node", id, to: index }, summary: `Brought ${nodeWords(node)} ${said}`, touched: [id] };
};

const endName = (raw: unknown) => (typeof raw === "string" ? raw : isObject(raw) && typeof raw.nodeId === "string" ? raw.nodeId : "edge");

const addEdge: Handler = (board, op) => {
  const { op: _, index, ...fields } = op;
  const taken = takenIds(board);
  const id = fields.id ?? uniqueId(slugify(`${endName(fields.from)}-to-${endName(fields.to)}`) || "edge", taken);
  const edge = readEdge({ ...fields, id }, "add_edge");
  if (taken.has(edge.id)) throw new Error(`add_edge: the id "${edge.id}" is taken by ${describeId(board, edge.id)}; give the new edge another id.`);
  const from = nodeAt(board, edge.from.nodeId, `add_edge ("${edge.id}"): from`).node;
  const to = nodeAt(board, edge.to.nodeId, `add_edge ("${edge.id}"): to`).node;
  const at = readIndex(index, board.edges.length, `add_edge ("${edge.id}"): index`);
  const edges = [...board.edges.slice(0, at), edge, ...board.edges.slice(at)];
  return {
    document: finished({ ...board, edges }),
    inverse: { op: "delete_edges", ids: [edge.id] },
    summary: `Connected ${nodeName(from)} to ${nodeName(to)}${edge.label ? ` with ${quoted(edge.label)}` : ""} (${edge.id})`,
    touched: [edge.id],
  };
};

const REQUIRED_EDGE_FIELDS = ["from", "to", "routing", "arrowStart", "arrowEnd"];

const updateEdge: Handler = (board, op) => {
  const id = readId(op.id, "update_edge");
  const { edge, index } = edgeAt(board, id, "update_edge");
  const { op: _, id: __, ...changes } = op;
  const where = `update_edge ("${id}")`;
  const changeable = ["from", "to", "label", "routing", "waypoints", "arrowStart", "arrowEnd", "style"];
  refuseUnknownKeys(changes, changeable, where);
  if (Object.keys(changes).length === 0) throw new Error(`${where} needs a field to change: ${changeable.join(", ")}.`);
  const merged: Raw = { ...edge };
  const inverse: Operation = { op: "update_edge", id };
  for (const [field, value] of Object.entries(changes)) {
    if (value === null && REQUIRED_EDGE_FIELDS.includes(field)) throw new Error(`${where}: ${field} can't be removed, only changed.`);
    if (field === "style" && isObject(value)) {
      const style: Raw = { ...edge.style };
      const before: Raw = {};
      for (const [key, part] of Object.entries(value)) {
        before[key] = (edge.style as Raw | undefined)?.[key] ?? null;
        style[key] = part === null ? undefined : part;
      }
      merged.style = style;
      inverse.style = before;
      continue;
    }
    inverse[field] = (edge as unknown as Raw)[field] ?? null;
    merged[field] = value === null ? undefined : field === "from" || field === "to" ? readEdgeEnd(value, `${where}: ${field}`) : value;
  }
  const next = readEdge(merged, "update_edge");
  for (const end of [next.from, next.to]) nodeAt(board, end.nodeId, where);
  const edges = board.edges.map((candidate, at) => (at === index ? next : candidate));
  return { document: finished({ ...board, edges }), inverse, summary: `Changed the ${listed(Object.keys(changes))} of the edge ${edgeWords(next)}`, touched: [id] };
};

const deleteEdges: Handler = (board, op) => {
  allowOnly(op, ["ids"], "delete_edges");
  const ids = readIds(op.ids, "delete_edges: ids");
  for (const id of ids) edgeAt(board, id, "delete_edges");
  const deleted = new Set(ids);
  const restore: Operation[] = [];
  const edges = board.edges.filter((edge, index) => {
    if (deleted.has(edge.id)) restore.push({ op: "add_edge", ...edge, index });
    return !deleted.has(edge.id);
  });
  const gone = board.edges.filter((edge) => deleted.has(edge.id));
  return {
    document: finished({ ...board, edges }),
    inverse: together(restore),
    summary: gone.length === 1 ? `Deleted the edge ${edgeWords(gone[0]!)}` : `Deleted ${plural(gone.length, "edge")}`,
    touched: [],
  };
};

const ATOMIC = "Nothing in the batch was applied.";

const batch: Handler = (board, op) => {
  allowOnly(op, ["ops"], "batch");
  if (!Array.isArray(op.ops) || op.ops.length === 0) throw new Error('batch needs "ops", a list of one or more operations, applied in order and undone as one.');
  let current = board;
  const inverses: Operation[] = [];
  const summaries: string[] = [];
  const touched = new Set<string>();
  op.ops.forEach((sub, index) => {
    let applied: Applied;
    try {
      applied = applyOperation(current, sub);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const name = isObject(sub) && typeof sub.op === "string" ? ` (${sub.op})` : "";
      throw new Error(`Operation ${index + 1} of the batch${name}: ${message}${message.endsWith(ATOMIC) ? "" : ` ${ATOMIC}`}`);
    }
    current = applied.document;
    inverses.unshift(applied.inverse);
    summaries.push(applied.summary);
    for (const id of applied.touched) touched.add(id);
  });
  const present = takenIds(current);
  const summary = summaries.length <= 3 ? summaries.join("; ") : `${summaries.slice(0, 2).join("; ")}; and ${summaries.length - 2} more changes`;
  return { document: current, inverse: together(inverses), summary, touched: [...touched].filter((id) => present.has(id)) };
};

const replaceBoard: Handler = (board, op) => {
  allowOnly(op, ["board"], "replace_board");
  const next = readBoard(op.board, "replace_board: board");
  return {
    document: next,
    inverse: { op: "replace_board", board },
    summary: `Replaced the whole board with ${plural(next.nodes.length, "node")} and ${plural(next.edges.length, "edge")}`,
    touched: [...next.nodes, ...next.edges].map(({ id }) => id),
  };
};

const IMPORT_MODES = ["replace", "add"] as const;

const importExcalidraw: Handler = (board, op) => {
  allowOnly(op, ["excalidraw", "mode"], "import_excalidraw");
  const mode = op.mode ?? "replace";
  if (!IMPORT_MODES.includes(mode as (typeof IMPORT_MODES)[number])) throw new Error(`import_excalidraw: mode must be "replace" (the drawing takes the board's place) or "add" (it joins what is there); got ${JSON.stringify(mode)}.`);
  if (typeof op.excalidraw !== "string" && !isObject(op.excalidraw)) throw new Error('import_excalidraw needs "excalidraw": the .excalidraw file\'s JSON, as text or as an object.');
  const adding = mode === "add";
  const drawing = readExcalidraw(op.excalidraw, adding ? takenIds(board) : new Set());
  const next = adding ? { ...board, nodes: [...board.nodes, ...drawing.nodes], edges: [...board.edges, ...drawing.edges] } : { ...board, nodes: drawing.nodes, edges: drawing.edges };
  const skipped = drawing.skipped.length > 0 ? `; skipped ${drawing.skipped.join(", ")}` : "";
  return {
    document: finished(next),
    inverse: { op: "replace_board", board },
    summary: `${adding ? "Added" : "Replaced the board with"} ${plural(drawing.nodes.length, "node")} and ${plural(drawing.edges.length, "edge")} from Excalidraw${skipped}`,
    touched: [...drawing.nodes, ...drawing.edges].map(({ id }) => id),
  };
};

const autoLayout: Handler = (board, op) => {
  allowOnly(op, ["parentId", "direction", "gap", "layerGap"], "auto_layout");
  const parentId = op.parentId === undefined || op.parentId === null ? undefined : readId(op.parentId, "auto_layout: parentId");
  if (parentId !== undefined) {
    const { node } = nodeAt(board, parentId, "auto_layout: parentId");
    if (node.kind !== "container") throw new Error(`auto_layout: "${parentId}" is a ${node.kind}; give a container's id, or leave parentId out for the nodes outside any container.`);
  }
  const direction = op.direction ?? "right";
  if (!LAYOUT_DIRECTIONS.includes(direction as (typeof LAYOUT_DIRECTIONS)[number])) throw new Error(`auto_layout: direction must be "right" or "down"; got ${JSON.stringify(direction)}.`);
  const gap = op.gap === undefined ? undefined : readSize(op.gap, "auto_layout: gap");
  const layerGap = op.layerGap === undefined ? undefined : readSize(op.layerGap, "auto_layout: layerGap");
  const layout = layoutPlacements(board, { parentId, direction: direction as (typeof LAYOUT_DIRECTIONS)[number], gap, layerGap });
  if (layout.placements.size === 0) throw new Error(`auto_layout: ${parentId === undefined ? "the board has no nodes outside containers" : `"${parentId}" holds no nodes`} to lay out.`);
  const moved = moveTo(board, layout.placements);
  const unbent: Operation[] = [];
  const bendsGoneStale = (edge: BoardEdge) => (moved.displaced.has(edge.from.nodeId) || moved.displaced.has(edge.to.nodeId)) && !moved.shiftedEdges.has(edge.id);
  const edges = moved.document.edges.map((edge) => {
    if (!edge.waypoints || !bendsGoneStale(edge)) return edge;
    unbent.push({ op: "update_edge", id: edge.id, waypoints: edge.waypoints });
    const { waypoints: _, ...straight } = edge;
    return straight;
  });
  const restoreSize: Operation[] = [];
  let nodes = moved.document.nodes;
  if (layout.grow && parentId !== undefined) {
    const { node: container } = nodeAt(board, parentId, "auto_layout");
    restoreSize.push({ op: "resize_node", id: parentId, x: container.x, y: container.y, width: container.width, height: container.height });
    nodes = nodes.map((node) => (node.id === parentId ? { ...node, ...layout.grow! } : node));
  }
  const scope = parentId === undefined ? "the board" : nodeName(nodeAt(board, parentId, "auto_layout").node);
  return {
    document: finished({ ...moved.document, nodes, edges }),
    inverse: together([...restoreSize, ...unbent, moved.inverse]),
    summary: `Laid out ${plural(layout.placements.size, "node")} of ${scope} in ${plural(layout.layers, "layer")}, flowing ${direction}`,
    touched: [...new Set([...moved.touched, ...unbent.map((edit) => edit.id as string), ...(restoreSize.length > 0 ? [parentId!] : [])])],
  };
};

const HANDLERS: Record<string, Handler> = {
  set_meta: setMeta,
  add_node: addNode,
  update_node: updateNode,
  move_nodes: moveNodes,
  resize_node: resizeNode,
  delete_nodes: deleteNodes,
  set_parent: setParent,
  reorder_node: reorderNode,
  add_edge: addEdge,
  update_edge: updateEdge,
  delete_edges: deleteEdges,
  batch,
  auto_layout: autoLayout,
  import_excalidraw: importExcalidraw,
  replace_board: replaceBoard,
};

export const OPERATION_NAMES = Object.keys(HANDLERS);

const NO_SUCH_OPERATION = `Blueprint's operations: ${OPERATION_NAMES.join(", ")}. Its guide (plugin_guide with plugin "blueprint") shows each with an example.`;

/** Applies one operation to the board, without changing the board it was given. */
export function applyOperation(board: BoardDocument, operation: unknown): Applied {
  if (!isObject(operation) || typeof operation.op !== "string") throw new Error(`An operation is an object with an "op". ${NO_SUCH_OPERATION}`);
  const handler = Object.hasOwn(HANDLERS, operation.op) ? HANDLERS[operation.op] : undefined;
  if (!handler) throw new Error(`There is no operation "${operation.op}". ${NO_SUCH_OPERATION}`);
  return handler(board, operation);
}
