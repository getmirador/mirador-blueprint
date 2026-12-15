import { describe, expect, test } from "bun:test";
import { parseBoard, serializeBoard } from "../core/document.ts";
import { emptyBoard } from "../core/model.ts";
import { sample } from "./helpers.ts";

const minimal = (extra: object = {}) => JSON.stringify({ schemaVersion: 1, title: "T", nodes: [], edges: [], ...extra });
const withNode = (node: object) => minimal({ nodes: [{ id: "a", kind: "box", x: 0, y: 0, width: 10, height: 10, ...node }] });

describe("serialize", () => {
  test("writes two-space JSON with a trailing newline, each node and edge on its own lines and their small parts inline", () => {
    const text = serializeBoard(sample());
    expect(text.endsWith("}\n")).toBe(true);
    expect(text).toContain('\n  "nodes": [\n    {\n      "id": "vpc",\n      "kind": "container",');
    expect(text).toContain('      "style": { "fill": "#e7f5ff" }');
    expect(text).toContain('      "tags": ["edge"]');
    expect(text).toContain('      "to": { "nodeId": "pg", "port": "left" },');
    expect(text).toContain('      "waypoints": [{ "x": 260, "y": 120 }],');
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(sample())));
  });

  test("writes fields in one order whatever order the file had them in", () => {
    const scrambled = JSON.stringify({
      edges: [],
      nodes: [{ label: "A", height: 10, width: 10, y: 2, x: 1, style: { fontSize: 12, fill: "#fff" }, shape: "diamond", kind: "box", id: "a" }],
      title: "T",
      schemaVersion: 1,
    });
    const text = serializeBoard(parseBoard(scrambled));
    expect(text).toBe(
      '{\n  "schemaVersion": 1,\n  "title": "T",\n  "nodes": [\n    {\n      "id": "a",\n      "kind": "box",\n      "shape": "diamond",\n      "x": 1,\n      "y": 2,\n      "width": 10,\n      "height": 10,\n      "label": "A",\n      "style": { "fill": "#fff", "fontSize": 12 }\n    }\n  ],\n  "edges": []\n}\n',
    );
  });

  test("is stable: parse then serialize gives the same bytes", () => {
    const text = serializeBoard(sample());
    expect(serializeBoard(parseBoard(text))).toBe(text);
  });

  test("leaves out what is empty or the default, and fills in the defaults", () => {
    const board = parseBoard(
      minimal({
        nodes: [{ id: "a", kind: "box", x: 0, y: 0, width: 10, height: 10, body: "", tags: [], style: {} }, { id: "b", kind: "text", x: 0, y: 20, width: 10, height: 10 }],
        edges: [{ id: "e", from: "a", to: { nodeId: "b", port: "auto" }, label: "", waypoints: [] }],
      }),
    );
    expect(board.nodes[0]).toEqual({ id: "a", kind: "box", shape: "rect", x: 0, y: 0, width: 10, height: 10, label: "" });
    expect(board.edges[0]).toEqual({ id: "e", from: { nodeId: "a" }, to: { nodeId: "b" }, routing: "orthogonal", arrowStart: "none", arrowEnd: "arrow" });
  });

  test("keeps two decimals of every coordinate", () => {
    const board = parseBoard(withNode({ x: 10.123456, y: -0.001, width: 20.005 }));
    expect(board.nodes[0]).toMatchObject({ x: 10.12, y: 0, width: 20.01 });
  });
});

describe("parse", () => {
  test("an empty or blank file is an empty board", () => {
    expect(parseBoard("")).toEqual(emptyBoard());
    expect(parseBoard("  \n\t")).toEqual(emptyBoard());
  });

  test("skips a byte-order mark and turns CRLF in text into LF", () => {
    const board = parseBoard(`\uFEFF${withNode({ label: "one\r\ntwo" })}`);
    expect(board.nodes[0]!.label).toBe("one\ntwo");
  });

  test.each([
    ["not JSON", "{ nope", "isn't valid JSON"],
    ["no schemaVersion", JSON.stringify({ title: "T" }), 'needs "schemaVersion": 1'],
    ["a newer schemaVersion", JSON.stringify({ schemaVersion: 2 }), "written by a newer Blueprint"],
    ["a field Blueprint doesn't know", minimal({ colour: "red" }), "The board has a field Blueprint doesn't know: colour. Allowed: schemaVersion, title"],
    ["a kind it doesn't know", withNode({ kind: "service" }), 'kind must be one of "box", "container", "sticky", "file", "text"; got "service"'],
    ["a field the kind doesn't have", withNode({ filePath: "a.ts" }), 'nodes[0] ("a") has a field Blueprint doesn\'t know: filePath'],
    ["a bad id", withNode({ id: "has space" }), "needs an id of 1 to 64 letters"],
    ["a negative size", withNode({ width: -5 }), 'nodes[0] ("a"): width must be at least 1, got -5'],
    ["a missing coordinate", withNode({ x: undefined }), 'nodes[0] ("a"): x must be a number, got nothing'],
    ["a bad colour", withNode({ style: { fill: "url(x)" } }), "style.fill must be a colour"],
    ["an unknown shape", withNode({ shape: "hexagon" }), "shape must be one of"],
  ])("refuses %s, saying what is wrong", (_, text, message) => {
    expect(() => parseBoard(text)).toThrow(message);
  });

  test("refuses ids used twice, across nodes and edges", () => {
    const text = minimal({ nodes: [{ id: "a", kind: "box", x: 0, y: 0, width: 1, height: 1 }], edges: [{ id: "a", from: "a", to: "a" }] });
    expect(() => parseBoard(text)).toThrow('The id "a" is used twice');
  });

  test("refuses an edge to a node that isn't there", () => {
    const text = minimal({ nodes: [{ id: "a", kind: "box", x: 0, y: 0, width: 1, height: 1 }], edges: [{ id: "e", from: "a", to: "ghost" }] });
    expect(() => parseBoard(text)).toThrow('Edge "e" goes to "ghost", which isn\'t a node on this board.');
  });

  test("refuses a parent that isn't a container, and containers inside each other in a loop", () => {
    const box = { kind: "box", x: 0, y: 0, width: 1, height: 1 };
    const group = { kind: "container", x: 0, y: 0, width: 1, height: 1 };
    expect(() => parseBoard(minimal({ nodes: [{ id: "a", ...box }, { id: "b", ...box, parentId: "a" }] }))).toThrow('parentId "a", a box; only containers hold other nodes');
    expect(() => parseBoard(minimal({ nodes: [{ id: "a", ...group, parentId: "b" }, { id: "b", ...group, parentId: "a" }] }))).toThrow('"a" would end up inside itself (a → b → a)');
  });

  test("checks file cards' paths and lines", () => {
    const card = (fields: object) => withNode({ kind: "file", filePath: "src/a.ts", ...fields });
    expect(parseBoard(card({ filePath: "src\\a.ts" })).nodes[0]).toMatchObject({ filePath: "src/a.ts" });
    expect(() => parseBoard(card({ filePath: "/etc/passwd" }))).toThrow("is absolute; give the path from the workspace's root");
    expect(() => parseBoard(card({ filePath: "../secret.ts" }))).toThrow("leads out of the workspace");
    expect(() => parseBoard(card({ filePath: undefined }))).toThrow("needs filePath");
    expect(() => parseBoard(card({ lineEnd: 3 }))).toThrow("lineEnd needs lineStart too");
    expect(() => parseBoard(card({ lineStart: 9, lineEnd: 3 }))).toThrow("lineEnd (3) comes before lineStart (9)");
    expect(() => parseBoard(card({ lineStart: 0 }))).toThrow("must be a line number (1 or more)");
  });
});
