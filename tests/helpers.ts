import { expect } from "bun:test";
import { parseBoard, serializeBoard } from "../core/document.ts";
import type { BoardDocument } from "../core/model.ts";
import { applyOperation, type Applied } from "../core/ops.ts";

export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const field of Object.values(value)) deepFreeze(field);
  }
  return value;
}

export const board = (json: object): BoardDocument => deepFreeze(parseBoard(JSON.stringify({ schemaVersion: 1, title: "Test", gridSize: 20, snapToGrid: true, nodes: [], edges: [], ...json })));

/** A board with a container holding two boxes, a free box, a sticky note, a file card, and edges between them. */
export const sample = () =>
  board({
    title: "Payments",
    nodes: [
      { id: "vpc", kind: "container", x: 0, y: 0, width: 600, height: 300, label: "VPC", style: { fill: "#e7f5ff" } },
      { id: "api", kind: "box", shape: "rounded", x: 40, y: 80, width: 160, height: 80, label: "API Gateway", parentId: "vpc", tags: ["edge"] },
      { id: "pg", kind: "box", shape: "cylinder", x: 320, y: 80, width: 160, height: 80, label: "Postgres", parentId: "vpc" },
      { id: "user", kind: "box", shape: "ellipse", x: -300, y: 80, width: 120, height: 80, label: "User" },
      { id: "note", kind: "sticky", x: 700, y: 0, width: 180, height: 140, label: "Retry on 5xx?" },
      { id: "handler", kind: "file", x: 700, y: 200, width: 240, height: 96, label: "Handler", filePath: "src/pay.ts", lineStart: 10, lineEnd: 42 },
    ],
    edges: [
      { id: "user-api", from: "user", to: "api", label: "HTTPS" },
      { id: "api-pg", from: "api", to: { nodeId: "pg", port: "left" }, waypoints: [{ x: 260, y: 120 }], style: { dashed: true } },
      { id: "note-handler", from: "note", to: "handler", routing: "straight", arrowEnd: "none" },
    ],
  });

/**
 * Applies the operation and checks that undo (the inverse) brings back the same bytes, that undoing the undo and
 * applying the operation again (as Mirador's redo does) both bring back the changed board, and that nothing it was
 * given changed.
 */
export function applyChecked(before: BoardDocument, operation: object): Applied {
  deepFreeze(before);
  deepFreeze(operation);
  const original = serializeBoard(before);
  const applied = applyOperation(before, operation);
  const changed = serializeBoard(applied.document);
  expect(applied.document).toEqual(parseBoard(changed));
  expect(serializeBoard(parseBoard(changed))).toBe(changed);
  const undone = applyOperation(applied.document, applied.inverse);
  expect(serializeBoard(undone.document)).toBe(original);
  expect(serializeBoard(applyOperation(undone.document, undone.inverse).document)).toBe(changed);
  expect(serializeBoard(applyOperation(undone.document, operation).document)).toBe(changed);
  const stored = JSON.parse(JSON.stringify(applied.inverse));
  expect(serializeBoard(applyOperation(applied.document, stored).document)).toBe(original);
  expect(serializeBoard(before)).toBe(original);
  return applied;
}

export const nodeOf = (document: BoardDocument, id: string) => document.nodes.find((node) => node.id === id);
export const edgeOf = (document: BoardDocument, id: string) => document.edges.find((edge) => edge.id === id);
export const ids = (document: BoardDocument) => document.nodes.map(({ id }) => id);
