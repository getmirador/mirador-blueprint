import { describe, expect, test } from "bun:test";
import { serializeBoard } from "../core/document.ts";
import { excalidrawScene, exportToExcalidraw, importFromExcalidraw, readExcalidraw } from "../core/excalidraw.ts";
import { applyOperation } from "../core/ops.ts";
import { edgeOf, nodeOf, sample } from "./helpers.ts";

type Element = Record<string, any>;

/** The sample, with a container inside a container, a text, a body, and edges with every kind of end and routing. */
function everything() {
  return applyOperation(sample(), {
    op: "batch",
    ops: [
      { op: "add_node", id: "subnet", kind: "container", label: "Private subnet", x: 300, y: 40, width: 280, height: 240, parentId: "vpc", style: { stroke: "#2f9e44", dashed: true } },
      { op: "set_parent", ids: ["pg"], parentId: "subnet" },
      { op: "add_node", id: "title", kind: "text", label: "Payments backend", x: 0, y: -80, width: 300, height: 40, style: { fontSize: 28, color: "#1971c2" } },
      { op: "add_node", id: "cdn", kind: "box", shape: "cloud", label: "CDN", body: "Caches static files", x: -300, y: 260 },
      { op: "add_node", id: "decide", kind: "box", shape: "diamond", label: "Paid?", x: 1000, y: 0, style: { fill: "#fff3bf" } },
      { op: "add_edge", id: "cdn-user", from: { nodeId: "cdn", port: "top" }, to: { nodeId: "user", port: "bottom" }, routing: "curved", arrowStart: "dot", arrowEnd: "diamond", style: { color: "#e03131", strokeWidth: 1 } },
      { op: "add_edge", id: "handler-decide", from: "handler", to: "decide", label: "then", routing: "orthogonal", arrowStart: "arrow" },
      { op: "add_edge", id: "retry", from: "decide", to: "decide", label: "retry" },
    ],
  }).document;
}

const sceneOf = (board = everything()) => excalidrawScene(board) as { type: string; version: number; source: string; elements: Element[]; appState: Element; files: object };
const elementOf = (elements: Element[], id: string) => elements.find((element) => element.id === id)!;

/** The references a drawing must keep straight for Excalidraw to bind texts and arrows to what they belong to. */
function expectConsistent(elements: Element[]) {
  const byId = new Map(elements.map((element) => [element.id, element]));
  expect(byId.size).toBe(elements.length);
  for (const element of elements) {
    for (const bound of element.boundElements ?? []) {
      const other = byId.get(bound.id)!;
      expect(other.type).toBe(bound.type);
      if (bound.type === "text") expect(other.containerId).toBe(element.id);
      else expect([other.startBinding?.elementId, other.endBinding?.elementId]).toContain(element.id);
    }
    if (element.type === "text" && element.containerId) expect(byId.get(element.containerId)!.boundElements).toContainEqual({ type: "text", id: element.id });
    for (const binding of [element.startBinding, element.endBinding].filter(Boolean)) expect(byId.get(binding.elementId)!.boundElements).toContainEqual({ type: "arrow", id: element.id });
    if (element.frameId) expect(byId.get(element.frameId)!.type).toBe("frame");
    if (element.points) expect(element.points[0]).toEqual([0, 0]);
    for (const field of ["x", "y", "width", "height"]) expect(Number.isFinite(element[field])).toBe(true);
  }
}

describe("export", () => {
  test("writes an Excalidraw v2 scene whose texts and arrows are bound both ways", () => {
    const scene = sceneOf();
    expect(scene).toMatchObject({ type: "excalidraw", version: 2, source: "mirador-blueprint", appState: { name: "Payments", gridSize: 20 }, files: {} });
    expectConsistent(scene.elements);
  });

  test("draws an outer container as a frame and an inner one as a rectangle with its label on top, inside the frame", () => {
    const { elements } = sceneOf();
    expect(elementOf(elements, "vpc")).toMatchObject({ type: "frame", name: "VPC", frameId: null });
    expect(elementOf(elements, "subnet")).toMatchObject({ type: "rectangle", frameId: "vpc", strokeStyle: "dashed", strokeColor: "#2f9e44" });
    expect(elementOf(elements, "subnet:label")).toMatchObject({ type: "text", text: "Private subnet", verticalAlign: "top", containerId: "subnet", frameId: "vpc" });
    expect(elementOf(elements, "pg")).toMatchObject({ type: "rectangle", frameId: "vpc", roundness: { type: 3 } });
    expect(elements.findIndex(({ id }) => id === "vpc")).toBeLessThan(elements.findIndex(({ id }) => id === "api"));
  });

  test("draws each kind with its look: shapes, sticky notes, file cards and text", () => {
    const { elements } = sceneOf();
    expect(elementOf(elements, "user")).toMatchObject({ type: "ellipse", backgroundColor: "transparent" });
    expect(elementOf(elements, "decide")).toMatchObject({ type: "diamond", backgroundColor: "#fff3bf" });
    expect(elementOf(elements, "cdn:label")).toMatchObject({ text: "CDN\n\nCaches static files" });
    expect(elementOf(elements, "note")).toMatchObject({ type: "rectangle", backgroundColor: "#ffec99", roundness: null });
    expect(elementOf(elements, "handler:label")).toMatchObject({ text: "Handler\nsrc/pay.ts:10-42" });
    expect(elementOf(elements, "title")).toMatchObject({ type: "text", text: "Payments backend", fontSize: 28, strokeColor: "#1971c2", containerId: null });
  });

  test("draws edges as arrows bound to their nodes, with their heads, dashes, labels and routes", () => {
    const { elements } = sceneOf();
    expect(elementOf(elements, "api-pg")).toMatchObject({ type: "arrow", strokeStyle: "dashed", startBinding: { elementId: "api", focus: 0 }, endBinding: { elementId: "pg" }, startArrowhead: null, endArrowhead: "arrow" });
    expect(elementOf(elements, "cdn-user")).toMatchObject({ startArrowhead: "circle", endArrowhead: "diamond", roundness: { type: 2 }, strokeColor: "#e03131", strokeWidth: 1 });
    expect(elementOf(elements, "user-api:label")).toMatchObject({ text: "HTTPS", containerId: "user-api" });
    const orthogonal = elementOf(elements, "handler-decide");
    expect(orthogonal.points.length).toBeGreaterThan(2);
    for (const [index, point] of orthogonal.points.slice(1).entries()) {
      const previous = orthogonal.points[index];
      expect(point[0] === previous[0] || point[1] === previous[1]).toBe(true);
    }
    expect(elementOf(elements, "retry").points).toHaveLength(5);
  });

  test("gives the same text for the same board", () => {
    expect(exportToExcalidraw(everything())).toBe(exportToExcalidraw(everything()));
    expect(exportToExcalidraw(everything()).endsWith("}\n")).toBe(true);
  });
});

describe("round trip", () => {
  test("a board exported and imported again is the same board, to the byte", () => {
    const board = everything();
    expect(serializeBoard(importFromExcalidraw(exportToExcalidraw(board)))).toBe(serializeBoard(board));
  });

  test("keeps the board's order even though containers are drawn first", () => {
    const board = applyOperation(everything(), { op: "reorder_node", id: "vpc", to: "front" }).document;
    expect(serializeBoard(importFromExcalidraw(exportToExcalidraw(board)))).toBe(serializeBoard(board));
  });

  test("what was changed in Excalidraw comes back changed; the rest comes back as it was", () => {
    const scene = sceneOf();
    const pg = elementOf(scene.elements, "pg");
    pg.x += 100;
    elementOf(scene.elements, "api:label").originalText = "Gateway v2";
    elementOf(scene.elements, "user").strokeColor = "#c92a2a";
    elementOf(scene.elements, "note-handler").isDeleted = true;
    elementOf(scene.elements, "decide").type = "ellipse";
    const back = importFromExcalidraw(JSON.stringify(scene));
    expect(nodeOf(back, "pg")).toMatchObject({ shape: "cylinder", x: 420, parentId: "subnet" });
    expect(nodeOf(back, "api")).toMatchObject({ label: "Gateway v2", tags: ["edge"], shape: "rounded" });
    expect(nodeOf(back, "user")).toMatchObject({ style: { stroke: "#c92a2a" } });
    expect(nodeOf(back, "decide")).toMatchObject({ shape: "ellipse", style: { fill: "#fff3bf" } });
    expect(edgeOf(back, "note-handler")).toBeUndefined();
    expect(edgeOf(back, "api-pg")).toEqual(edgeOf(everything(), "api-pg"));
    expect(nodeOf(back, "handler")).toEqual(nodeOf(everything(), "handler"));
  });

  test("reads an element whose Blueprint copy is broken from what the drawing shows", () => {
    const scene = sceneOf();
    elementOf(scene.elements, "pg").customData.blueprint.node = { kind: "service" };
    elementOf(scene.elements, "user").customData.blueprint.node = "user";
    const back = importFromExcalidraw(JSON.stringify(scene));
    expect(nodeOf(back, "postgres")).toMatchObject({ kind: "box", shape: "rounded", label: "Postgres", parentId: "vpc" });
    expect(nodeOf(back, "user")).toMatchObject({ kind: "box", shape: "ellipse", label: "User" });
  });

  test("an edited body-and-label text becomes the label", () => {
    const scene = sceneOf();
    elementOf(scene.elements, "cdn:label").originalText = "Edge cache";
    expect(nodeOf(importFromExcalidraw(JSON.stringify(scene)), "cdn")).toMatchObject({ label: "Edge cache", shape: "cloud" });
    expect(nodeOf(importFromExcalidraw(JSON.stringify(scene)), "cdn")).not.toHaveProperty("body");
  });
});

const base = { angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, isDeleted: false, boundElements: null, locked: false };

/** A drawing as Excalidraw itself writes one: random ids, labels bound or grouped, arrows bound or merely close. */
const drawn = {
  type: "excalidraw",
  version: 2,
  source: "https://excalidraw.com",
  elements: [
    { ...base, id: "Fr4m3xyz", type: "frame", x: 0, y: 0, width: 500, height: 300, name: "Backend" },
    { ...base, id: "R3ctAAAA", type: "rectangle", x: 40, y: 60, width: 160, height: 80, roundness: { type: 3 }, frameId: "Fr4m3xyz", backgroundColor: "#a5d8ff", strokeStyle: "dashed", boundElements: [{ type: "text", id: "T3xtAAAA" }, { type: "arrow", id: "Arr0wAAA" }] },
    { ...base, id: "T3xtAAAA", type: "text", x: 100, y: 88, width: 40, height: 25, text: "API", originalText: "API", fontSize: 20, containerId: "R3ctAAAA", frameId: "Fr4m3xyz" },
    { ...base, id: "E11ipse0", type: "ellipse", x: 300, y: 60, width: 120, height: 80, frameId: "Fr4m3xyz", groupIds: ["g1"], boundElements: [{ type: "arrow", id: "Arr0wAAA" }] },
    { ...base, id: "T3xtBBBB", type: "text", x: 330, y: 88, width: 60, height: 25, text: "Cache", fontSize: 16, strokeColor: "#000000", groupIds: ["g1"], frameId: "Fr4m3xyz" },
    { ...base, id: "D1am0000", type: "diamond", x: 600, y: 60, width: 100, height: 100 },
    { ...base, id: "Arr0wAAA", type: "arrow", x: 200, y: 100, width: 100, height: 0, points: [[0, 0], [100, 0]], startBinding: { elementId: "R3ctAAAA", focus: 0, gap: 1 }, endBinding: { elementId: "E11ipse0", fixedPoint: [0, 0.5], mode: "orbit" }, startArrowhead: "circle", endArrowhead: "triangle", roundness: { type: 2 }, boundElements: [{ type: "text", id: "T3xtCCCC" }] },
    { ...base, id: "T3xtCCCC", type: "text", x: 230, y: 90, width: 40, height: 20, text: "reads", containerId: "Arr0wAAA" },
    { ...base, id: "Arr0wBBB", type: "arrow", x: 425, y: 100, width: 175, height: 10, points: [[0, 0], [90, 0], [175, 10]], startBinding: null, endBinding: null, roundness: { type: 2 }, endArrowhead: "arrow" },
    { ...base, id: "L1ne0000", type: "line", x: 1000, y: 1000, width: 50, height: 50, points: [[0, 0], [50, 50]] },
    { ...base, id: "Fr33dr4w", type: "freedraw", x: 0, y: 400, width: 10, height: 10, points: [[0, 0], [10, 10]] },
    { ...base, id: "G0ne0000", type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: true },
    { ...base, id: "T1tle000", type: "text", x: 0, y: -60, width: 300, height: 35, text: "Payments backend", fontSize: 28 },
  ],
  appState: { gridSize: null, viewBackgroundColor: "#ffffff" },
  files: {},
};

describe("import of a drawing made in Excalidraw", () => {
  const imported = () => importFromExcalidraw(JSON.stringify(drawn));

  test("turns frames into containers and shapes into boxes, with labels bound or grouped, and ids from the labels", () => {
    const board = imported();
    expect(board.nodes.map(({ id }) => id)).toEqual(["backend", "api", "cache", "box", "payments-backend"]);
    expect(nodeOf(board, "backend")).toEqual({ id: "backend", kind: "container", x: 0, y: 0, width: 500, height: 300, label: "Backend" });
    expect(nodeOf(board, "api")).toEqual({ id: "api", kind: "box", shape: "rounded", x: 40, y: 60, width: 160, height: 80, label: "API", parentId: "backend", style: { fill: "#a5d8ff", dashed: true } });
    expect(nodeOf(board, "cache")).toMatchObject({ shape: "ellipse", label: "Cache", parentId: "backend", style: { fontSize: 16 } });
    expect(nodeOf(board, "box")).toMatchObject({ shape: "diamond", label: "" });
    expect(nodeOf(board, "payments-backend")).toMatchObject({ kind: "text", label: "Payments backend", style: { fontSize: 28 } });
    expect(board.gridSize).toBe(20);
  });

  test("joins bound arrows to their shapes, and loose arrows to the shapes they end at", () => {
    const board = imported();
    expect(board.edges).toEqual([
      { id: "api-to-cache", from: { nodeId: "api" }, to: { nodeId: "cache" }, label: "reads", routing: "straight", arrowStart: "dot", arrowEnd: "arrow" },
      { id: "cache-to-box", from: { nodeId: "cache" }, to: { nodeId: "box" }, routing: "curved", waypoints: [{ x: 515, y: 100 }], arrowStart: "none", arrowEnd: "arrow" },
    ]);
  });

  test("says what it left out", () => {
    expect(readExcalidraw(JSON.stringify(drawn), new Set()).skipped).toEqual(["1 freedraw", "1 arrow or line not attached to any shape"]);
  });

  test("gives ids that don't clash with the ones taken", () => {
    const { nodes, edges } = readExcalidraw(drawn, new Set(["api", "backend"]));
    expect(nodes.map(({ id }) => id)).toEqual(["backend-2", "api-2", "cache", "box", "payments-backend"]);
    expect(nodes[1]!.parentId).toBe("backend-2");
    expect(edges[0]!.from.nodeId).toBe("api-2");
  });
});
