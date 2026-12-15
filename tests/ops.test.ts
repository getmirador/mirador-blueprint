import { describe, expect, test } from "bun:test";
import { serializeBoard } from "../core/document.ts";
import { exportToExcalidraw } from "../core/excalidraw.ts";
import { emptyBoard } from "../core/model.ts";
import { applyOperation } from "../core/ops.ts";
import { applyChecked, board, deepFreeze, edgeOf, ids, nodeOf, sample } from "./helpers.ts";

describe("set_meta", () => {
  test("renames the board and sets the grid, undone exactly", () => {
    const applied = applyChecked(sample(), { op: "set_meta", title: "Checkout", gridSize: 10, snapToGrid: false });
    expect(applied.document).toMatchObject({ title: "Checkout", gridSize: 10, snapToGrid: false });
    expect(applied.summary).toBe("Renamed the board “Checkout”, set the grid to 10 px and turned snapping off");
    expect(applied.touched).toEqual([]);
  });

  test("null removes the grid and the view; the undo brings them back", () => {
    const withView = applyChecked(sample(), { op: "set_meta", viewport: { x: 10, y: 20, zoom: 1.5 } }).document;
    const applied = applyChecked(withView, { op: "set_meta", gridSize: null, viewport: null });
    expect(applied.document.gridSize).toBeUndefined();
    expect(applied.document.viewport).toBeUndefined();
  });

  test("refuses nothing to set", () => {
    expect(() => applyOperation(sample(), { op: "set_meta" })).toThrow("set_meta needs at least one of title, gridSize, snapToGrid or viewport");
  });
});

describe("add_node", () => {
  test("adds a node with its kind's size, an id from its label, on top", () => {
    const applied = applyChecked(sample(), { op: "add_node", kind: "box", shape: "diamond", label: "Is it paid?", x: 100, y: 400 });
    expect(applied.document.nodes.at(-1)).toEqual({ id: "is-it-paid", kind: "box", shape: "diamond", x: 100, y: 400, width: 160, height: 80, label: "Is it paid?" });
    expect(applied.summary).toBe("Added diamond “Is it paid?” (is-it-paid)");
    expect(applied.touched).toEqual(["is-it-paid"]);
    expect(applied.inverse).toEqual({ op: "delete_nodes", ids: ["is-it-paid"] });
  });

  test("gives a free id when the label's is taken, the same one every time", () => {
    const applied = applyChecked(sample(), { op: "add_node", label: "Postgres!", x: 0, y: 500 });
    expect(nodeOf(applied.document, "postgres")).toBeDefined();
    const again = applyChecked(applied.document, { op: "add_node", label: "Postgres", x: 0, y: 600 });
    expect(nodeOf(again.document, "postgres-2")).toBeDefined();
    expect(applyChecked(sample(), { op: "add_node", kind: "sticky", x: 0, y: 0 }).touched).toEqual(["sticky"]);
  });

  test("adds into a container, at a given place in the order", () => {
    const applied = applyChecked(sample(), { op: "add_node", id: "queue", label: "Queue", x: 200, y: 200, parentId: "vpc", index: 1 });
    expect(ids(applied.document).slice(0, 3)).toEqual(["vpc", "queue", "api"]);
    expect(nodeOf(applied.document, "queue")!.parentId).toBe("vpc");
  });

  test("adds a file card", () => {
    const applied = applyChecked(sample(), { op: "add_node", kind: "file", id: "router", filePath: "src/router.ts", lineStart: 5, symbol: "route", x: 1000, y: 0 });
    expect(nodeOf(applied.document, "router")).toEqual({ id: "router", kind: "file", x: 1000, y: 0, width: 240, height: 96, label: "", filePath: "src/router.ts", lineStart: 5, symbol: "route" });
  });

  test.each([
    [{ id: "pg", x: 0, y: 0 }, 'add_node: the id "pg" is taken by the cylinder “Postgres” (pg)'],
    [{ id: "user-api", x: 0, y: 0 }, 'add_node: the id "user-api" is taken by the edge user → api'],
    [{ id: "x", x: 0, y: 0, parentId: "api" }, 'parentId "api" is a box; only containers hold other nodes'],
    [{ id: "x", x: 0, y: 0, parentId: "nope" }, 'add_node ("x"): parentId: there is no node "nope" on this board; its nodes: vpc, api, pg, user, note, handler.'],
    [{ id: "x", y: 0 }, 'add_node ("x"): x must be a number, got nothing.'],
    [{ id: "x", kind: "server", x: 0, y: 0 }, "add_node: kind must be one of box, container, sticky, file, text"],
    [{ id: "x", x: 0, y: 0, colour: "red" }, "add_node (\"x\") has a field Blueprint doesn't know: colour. Allowed: id, kind, x, y, width, height, label, body, parentId, style, tags, shape."],
    [{ id: "x", x: 0, y: 0, index: 99 }, 'add_node ("x"): index must be a whole number from 0 to 6'],
  ])("refuses %j", (fields, message) => {
    expect(() => applyOperation(sample(), { op: "add_node", ...fields })).toThrow(message);
  });
});

describe("update_node", () => {
  test("changes the fields given and merges style, undone exactly", () => {
    const applied = applyChecked(sample(), { op: "update_node", id: "api", label: "Gateway", body: "Rate limits", style: { stroke: "#ff0000" }, tags: ["edge", "public"] });
    expect(nodeOf(applied.document, "api")).toMatchObject({ label: "Gateway", body: "Rate limits", style: { stroke: "#ff0000" }, tags: ["edge", "public"] });
    expect(applied.summary).toBe("Changed the label, body, style and tags of rounded box “Gateway” (api)");
    expect(applied.touched).toEqual(["api"]);
    expect(applied.inverse).toEqual({ op: "update_node", id: "api", label: "API Gateway", body: null, style: { stroke: null }, tags: ["edge"] });
  });

  test("null removes an optional field or one style field", () => {
    const vpc = applyChecked(sample(), { op: "update_node", id: "vpc", style: { fill: null } }).document;
    expect(nodeOf(vpc, "vpc")!.style).toBeUndefined();
    const card = applyChecked(sample(), { op: "update_node", id: "handler", lineEnd: null, lineStart: 3, symbol: "pay" }).document;
    expect(nodeOf(card, "handler")).toMatchObject({ lineStart: 3, symbol: "pay" });
    expect(nodeOf(card, "handler")).not.toHaveProperty("lineEnd");
    expect(applyChecked(sample(), { op: "update_node", id: "api", style: null }).document.nodes[1]!.style).toBeUndefined();
  });

  test("changes a box's shape", () => {
    expect(nodeOf(applyChecked(sample(), { op: "update_node", id: "pg", shape: "cloud" }).document, "pg")).toMatchObject({ shape: "cloud" });
  });

  test.each([
    [{ id: "api", x: 5 }, "update_node (\"api\") can't change x: use move_nodes."],
    [{ id: "api", parentId: null }, "can't change parentId: use set_parent."],
    [{ id: "api", kind: "sticky" }, "can't change kind: a kind stays"],
    [{ id: "api", label: null }, "label can't be removed, only changed."],
    [{ id: "note", shape: "rect" }, "update_node (\"note\"), a sticky, has a field Blueprint doesn't know: shape."],
    [{ id: "handler", lineStart: null }, "lineEnd needs lineStart too"],
    [{ id: "api" }, "update_node (\"api\") needs a field to change"],
    [{ id: "user-api", label: "x" }, 'update_node: "user-api" is an edge, not a node'],
  ])("refuses %j", (fields, message) => {
    expect(() => applyOperation(sample(), { op: "update_node", ...fields })).toThrow(message);
  });
});

describe("move_nodes", () => {
  test("moves a container with everything inside, and the bends of edges inside it", () => {
    const applied = applyChecked(sample(), { op: "move_nodes", ids: ["vpc"], dx: 100, dy: -20 });
    expect(nodeOf(applied.document, "vpc")).toMatchObject({ x: 100, y: -20 });
    expect(nodeOf(applied.document, "api")).toMatchObject({ x: 140, y: 60 });
    expect(nodeOf(applied.document, "pg")).toMatchObject({ x: 420, y: 60 });
    expect(nodeOf(applied.document, "user")).toMatchObject({ x: -300, y: 80 });
    expect(edgeOf(applied.document, "api-pg")!.waypoints).toEqual([{ x: 360, y: 100 }]);
    expect(applied.summary).toBe("Moved container “VPC” (vpc) with the 2 nodes inside");
    expect(applied.touched).toEqual(["vpc", "api", "pg", "api-pg"]);
    expect(applied.inverse).toEqual({ op: "move_nodes", positions: [{ id: "vpc", x: 0, y: 0 }, { id: "api", x: 40, y: 80 }, { id: "pg", x: 320, y: 80 }] });
  });

  test("moves a container and its child once each when both are selected", () => {
    const applied = applyChecked(sample(), { op: "move_nodes", ids: ["vpc", "api"], dx: 10, dy: 10 });
    expect(nodeOf(applied.document, "api")).toMatchObject({ x: 50, y: 90 });
  });

  test("keeps an edge's bends where they are when only one end moved", () => {
    const applied = applyChecked(sample(), { op: "move_nodes", ids: ["pg"], dx: 50, dy: 0 });
    expect(edgeOf(applied.document, "api-pg")!.waypoints).toEqual([{ x: 260, y: 120 }]);
  });

  test("puts nodes at given positions; a container's other nodes come along", () => {
    const applied = applyChecked(sample(), { op: "move_nodes", positions: [{ id: "vpc", x: 20, y: 20 }, { id: "pg", x: 400, y: 200 }] });
    expect(nodeOf(applied.document, "api")).toMatchObject({ x: 60, y: 100 });
    expect(nodeOf(applied.document, "pg")).toMatchObject({ x: 400, y: 200 });
  });

  test("undoes moves by fractions exactly", () => {
    let current = sample();
    for (const [dx, dy] of [[0.1, 0.2], [0.07, -0.33], [1e-3, 7.777]]) current = applyChecked(current, { op: "move_nodes", ids: ["vpc", "user"], dx, dy }).document;
    expect(nodeOf(current, "api")!.x).toBe(40.17);
  });

  test.each([
    [{ ids: ["api"] }, 'move_nodes needs "dx" and/or "dy"'],
    [{ ids: ["ghost"], dx: 1 }, 'move_nodes: there is no node "ghost"'],
    [{ ids: [], dx: 1 }, "move_nodes: ids must be a list of one or more ids"],
    [{ ids: ["api"], dx: 1, positions: [] }, 'move_nodes takes either "ids" with "dx" and "dy", or "positions", not both.'],
    [{ positions: [{ id: "api", x: 1, y: 1 }, { id: "api", x: 2, y: 2 }] }, '"api" is placed twice'],
    [{ ids: ["api"], dx: "10" }, "move_nodes: dx must be a number"],
  ])("refuses %j", (fields, message) => {
    expect(() => applyOperation(sample(), { op: "move_nodes", ...fields })).toThrow(message);
  });
});

describe("resize_node", () => {
  test("resizes, and moves the top-left corner when given; the inverse holds all four", () => {
    const applied = applyChecked(sample(), { op: "resize_node", id: "vpc", width: 800, x: -20 });
    expect(nodeOf(applied.document, "vpc")).toMatchObject({ x: -20, y: 0, width: 800, height: 300 });
    expect(nodeOf(applied.document, "api")).toMatchObject({ x: 40 });
    expect(applied.inverse).toEqual({ op: "resize_node", id: "vpc", x: 0, y: 0, width: 600, height: 300 });
    expect(applied.summary).toBe("Resized container “VPC” (vpc) to 800×300");
  });

  test("refuses a size under 1 and nothing to change", () => {
    expect(() => applyOperation(sample(), { op: "resize_node", id: "api", width: 0 })).toThrow('resize_node ("api"): width must be at least 1');
    expect(() => applyOperation(sample(), { op: "resize_node", id: "api" })).toThrow("resize_node needs width and/or height");
  });
});

describe("delete_nodes", () => {
  test("deletes nodes with their edges; undo restores them in place", () => {
    const applied = applyChecked(sample(), { op: "delete_nodes", ids: ["api"] });
    expect(ids(applied.document)).toEqual(["vpc", "pg", "user", "note", "handler"]);
    expect(applied.document.edges.map(({ id }) => id)).toEqual(["note-handler"]);
    expect(applied.summary).toBe("Deleted rounded box “API Gateway” (api) and 2 edges to it");
  });

  test("a deleted container's nodes move up a level; undo puts them back inside", () => {
    const nested = applyChecked(sample(), {
      op: "batch",
      ops: [
        { op: "add_node", id: "subnet", kind: "container", label: "Subnet", x: 20, y: 40, width: 500, height: 240, parentId: "vpc" },
        { op: "set_parent", ids: ["api", "pg"], parentId: "subnet" },
      ],
    }).document;
    const applied = applyChecked(nested, { op: "delete_nodes", ids: ["subnet"] });
    expect(nodeOf(applied.document, "api")!.parentId).toBe("vpc");
    expect(applied.touched).toEqual(["api", "pg"]);
    expect(applied.summary).toBe("Deleted container “Subnet” (subnet); 2 nodes inside moved up a level");
    const outer = applyChecked(nested, { op: "delete_nodes", ids: ["vpc"] });
    expect(nodeOf(outer.document, "subnet")!.parentId).toBeUndefined();
    expect(nodeOf(outer.document, "api")!.parentId).toBe("subnet");
  });

  test("deletes a container together with what it holds, in any order, and restores parents on undo", () => {
    const reordered = applyChecked(sample(), { op: "reorder_node", id: "vpc", to: "front" }).document;
    const applied = applyChecked(reordered, { op: "delete_nodes", ids: ["api", "vpc", "pg"] });
    expect(ids(applied.document)).toEqual(["user", "note", "handler"]);
    expect(applied.summary).toBe("Deleted 3 nodes and 2 edges to them");
    expect(applied.inverse).toMatchObject({ op: "batch" });
  });

  test("refuses ids that aren't nodes", () => {
    expect(() => applyOperation(sample(), { op: "delete_nodes", ids: ["api", "ghost"] })).toThrow('delete_nodes: there is no node "ghost"');
  });
});

describe("set_parent", () => {
  test("puts nodes into a container and takes them out, undone per former parent", () => {
    const into = applyChecked(sample(), { op: "set_parent", ids: ["user", "api"], parentId: "vpc" });
    expect(nodeOf(into.document, "user")!.parentId).toBe("vpc");
    expect(into.summary).toBe("Put 2 nodes into “VPC” (vpc)");
    expect(into.touched).toEqual(["user", "api", "vpc"]);
    expect(into.inverse).toEqual({ op: "set_parent", ids: ["user"], parentId: null });
    const out = applyChecked(sample(), { op: "set_parent", ids: ["api"], parentId: null });
    expect(nodeOf(out.document, "api")!.parentId).toBeUndefined();
    expect(out.summary).toBe("Took rounded box “API Gateway” (api) out of its container");
  });

  test("refuses a loop of containers, a parent that isn't a container, and a missing parentId", () => {
    const nested = applyChecked(sample(), { op: "add_node", id: "inner", kind: "container", x: 10, y: 10, width: 100, height: 100, parentId: "vpc" }).document;
    expect(() => applyOperation(nested, { op: "set_parent", ids: ["vpc"], parentId: "inner" })).toThrow('set_parent: "inner" is inside "vpc" (inner → vpc), so "vpc" can\'t go inside "inner".');
    expect(() => applyOperation(nested, { op: "set_parent", ids: ["vpc"], parentId: "vpc" })).toThrow('"vpc" can\'t go inside itself');
    expect(() => applyOperation(nested, { op: "set_parent", ids: ["user"], parentId: "api" })).toThrow('"api" is a box; only containers hold other nodes');
    expect(() => applyOperation(nested, { op: "set_parent", ids: ["user"] })).toThrow("set_parent needs parentId");
  });
});

describe("reorder_node", () => {
  test.each([
    ["front", ["vpc", "pg", "user", "note", "handler", "api"], "Brought rounded box “API Gateway” (api) to the front"],
    ["back", ["api", "vpc", "pg", "user", "note", "handler"], "Brought rounded box “API Gateway” (api) to the back"],
    ["forward", ["vpc", "pg", "api", "user", "note", "handler"], "Brought rounded box “API Gateway” (api) to position 2 of 5"],
    ["backward", ["api", "vpc", "pg", "user", "note", "handler"], "Brought rounded box “API Gateway” (api) to the back"],
    [3, ["vpc", "pg", "user", "api", "note", "handler"], "Brought rounded box “API Gateway” (api) to position 3 of 5"],
  ])("moves a node %p in the order", (to, order, summary) => {
    const applied = applyChecked(sample(), { op: "reorder_node", id: "api", to });
    expect(ids(applied.document)).toEqual(order);
    expect(applied.summary).toBe(summary);
    expect(applied.inverse).toEqual({ op: "reorder_node", id: "api", to: 1 });
  });

  test("refuses a place outside the order", () => {
    expect(() => applyOperation(sample(), { op: "reorder_node", id: "api", to: 6 })).toThrow('reorder_node: to must be one of "front", "back", "forward", "backward" or a position from 0 (back) to 5 (front); got 6.');
  });
});

describe("add_edge, update_edge and delete_edges", () => {
  test("adds an edge with an id from its ends", () => {
    const applied = applyChecked(sample(), { op: "add_edge", from: "api", to: { nodeId: "handler", port: "left" }, label: "calls", routing: "curved", arrowStart: "dot", arrowEnd: "diamond", style: { color: "#c92a2a", strokeWidth: 3 } });
    expect(edgeOf(applied.document, "api-to-handler")).toEqual({
      id: "api-to-handler",
      from: { nodeId: "api" },
      to: { nodeId: "handler", port: "left" },
      label: "calls",
      routing: "curved",
      arrowStart: "dot",
      arrowEnd: "diamond",
      style: { color: "#c92a2a", strokeWidth: 3 },
    });
    expect(applied.summary).toBe("Connected “API Gateway” (api) to “Handler” (handler) with “calls” (api-to-handler)");
    expect(applied.touched).toEqual(["api-to-handler"]);
    expect(applyChecked(applied.document, { op: "add_edge", from: "api", to: "handler" }).touched).toEqual(["api-to-handler-2"]);
  });

  test("refuses ends that aren't nodes and a taken id", () => {
    expect(() => applyOperation(sample(), { op: "add_edge", from: "api", to: "ghost" })).toThrow('add_edge ("api-to-ghost"): to: there is no node "ghost" on this board');
    expect(() => applyOperation(sample(), { op: "add_edge", id: "api", from: "api", to: "pg" })).toThrow('add_edge: the id "api" is taken by the rounded box “API Gateway” (api)');
    expect(() => applyOperation(sample(), { op: "add_edge", from: "api", to: "pg", routing: "zigzag" })).toThrow('routing must be one of "orthogonal", "curved", "straight"');
  });

  test("updates an edge's ends, label, routing and style; null removes", () => {
    const applied = applyChecked(sample(), { op: "update_edge", id: "api-pg", to: "handler", label: "reads", waypoints: null, routing: "straight", style: { dashed: null, color: "#000" } });
    expect(edgeOf(applied.document, "api-pg")).toEqual({ id: "api-pg", from: { nodeId: "api" }, to: { nodeId: "handler" }, label: "reads", routing: "straight", arrowStart: "none", arrowEnd: "arrow", style: { color: "#000" } });
    expect(applied.inverse).toEqual({ op: "update_edge", id: "api-pg", to: { nodeId: "pg", port: "left" }, label: null, waypoints: [{ x: 260, y: 120 }], routing: "orthogonal", style: { dashed: true, color: null } });
    expect(() => applyOperation(sample(), { op: "update_edge", id: "api-pg", to: "ghost" })).toThrow('there is no node "ghost"');
    expect(() => applyOperation(sample(), { op: "update_edge", id: "api-pg", routing: null })).toThrow("routing can't be removed, only changed");
    expect(() => applyOperation(sample(), { op: "update_edge", id: "api", label: "x" })).toThrow('update_edge: "api" is a node, not an edge');
  });

  test("deletes edges and restores them in their places", () => {
    const applied = applyChecked(sample(), { op: "delete_edges", ids: ["user-api", "note-handler"] });
    expect(applied.document.edges.map(({ id }) => id)).toEqual(["api-pg"]);
    expect(applied.summary).toBe("Deleted 2 edges");
    expect(applyChecked(sample(), { op: "delete_edges", ids: ["api-pg"] }).summary).toBe("Deleted the edge api → pg (api-pg)");
  });
});

describe("batch", () => {
  const architecture = {
    op: "batch",
    ops: [
      { op: "set_meta", title: "Checkout" },
      { op: "add_node", id: "web", label: "Web app", x: 0, y: 0 },
      { op: "add_node", id: "svc", label: "Checkout service", x: 240, y: 0 },
      { op: "add_node", id: "db", label: "Orders DB", shape: "cylinder", x: 480, y: 0 },
      { op: "add_edge", from: "web", to: "svc", label: "REST" },
      { op: "add_edge", from: "svc", to: "db" },
    ],
  };

  test("builds a diagram in one step and undoes it in one", () => {
    const applied = applyChecked(deepFreeze(emptyBoard()), architecture);
    expect(ids(applied.document)).toEqual(["web", "svc", "db"]);
    expect(applied.touched).toEqual(["web", "svc", "db", "web-to-svc", "svc-to-db"]);
    expect(applied.summary).toBe("Renamed the board “Checkout”; Added box “Web app” (web); and 4 more changes");
    expect(applied.inverse).toEqual({
      op: "batch",
      ops: [
        { op: "delete_edges", ids: ["svc-to-db"] },
        { op: "delete_edges", ids: ["web-to-svc"] },
        { op: "delete_nodes", ids: ["db"] },
        { op: "delete_nodes", ids: ["svc"] },
        { op: "delete_nodes", ids: ["web"] },
        { op: "set_meta", title: "Untitled board" },
      ],
    });
  });

  test("applies nothing when one operation fails, and says which", () => {
    const failing = { op: "batch", ops: [...architecture.ops, { op: "add_edge", from: "db", to: "cache" }] };
    expect(() => applyOperation(emptyBoard(), failing)).toThrow('Operation 7 of the batch (add_edge): add_edge ("db-to-cache"): to: there is no node "cache" on this board; its nodes: web, svc, db. Nothing in the batch was applied.');
  });

  test("nests, and names only what is still there as touched", () => {
    const applied = applyChecked(sample(), { op: "batch", ops: [{ op: "batch", ops: [{ op: "add_node", id: "tmp", x: 0, y: 0 }] }, { op: "delete_nodes", ids: ["tmp"] }, { op: "move_nodes", ids: ["user"], dx: 5 }] });
    expect(applied.touched).toEqual(["user"]);
    expect(serializeBoard(applied.document)).not.toContain("tmp");
  });

  test("refuses an empty batch", () => {
    expect(() => applyOperation(sample(), { op: "batch", ops: [] })).toThrow('batch needs "ops", a list of one or more operations');
  });
});

describe("auto_layout", () => {
  const chain = () =>
    board({
      nodes: [
        { id: "c", kind: "box", x: 0, y: 0, width: 100, height: 60 },
        { id: "a", kind: "box", x: 500, y: 500, width: 100, height: 60 },
        { id: "b", kind: "box", x: 50, y: 300, width: 100, height: 100 },
        { id: "d", kind: "box", x: 300, y: 50, width: 100, height: 60 },
      ],
      edges: [
        { id: "a-b", from: "a", to: "b", waypoints: [{ x: 10, y: 10 }] },
        { id: "b-c", from: "b", to: "c" },
        { id: "a-d", from: "a", to: "d" },
        { id: "c-a", from: "c", to: "a" },
      ],
    });

  test("lays the nodes out in layers along the edges, on the grid, and clears bends gone stale", () => {
    const applied = applyChecked(chain(), { op: "auto_layout" });
    const position = (id: string) => ({ x: nodeOf(applied.document, id)!.x, y: nodeOf(applied.document, id)!.y });
    expect(position("c")).toEqual({ x: 0, y: 80 });
    expect(position("a")).toEqual({ x: 180, y: 80 });
    expect(position("b").x).toBe(360);
    expect(position("d").x).toBe(360);
    expect(edgeOf(applied.document, "a-b")!.waypoints).toBeUndefined();
    expect(applied.summary).toBe("Laid out 4 nodes of the board in 3 layers, flowing right");
  });

  test("flows down when asked", () => {
    const applied = applyChecked(chain(), { op: "auto_layout", direction: "down", gap: 20, layerGap: 40 });
    expect(nodeOf(applied.document, "a")!.y).toBeGreaterThan(nodeOf(applied.document, "c")!.y);
  });

  test("lays out a container's nodes inside it, growing it to fit", () => {
    const crowded = applyChecked(sample(), {
      op: "batch",
      ops: ["q1", "q2", "q3", "q4"].map((id, index) => ({ op: "add_node", id, x: 30 * index, y: 30, parentId: "vpc" })).concat([{ op: "add_edge", from: "api", to: "q1" } as never]),
    }).document;
    const applied = applyChecked(crowded, { op: "auto_layout", parentId: "vpc", direction: "down" });
    const vpc = nodeOf(applied.document, "vpc")!;
    for (const child of applied.document.nodes.filter(({ parentId }) => parentId === "vpc")) {
      expect(child.x).toBeGreaterThanOrEqual(vpc.x);
      expect(child.x + child.width).toBeLessThanOrEqual(vpc.x + vpc.width);
      expect(child.y + child.height).toBeLessThanOrEqual(vpc.y + vpc.height);
    }
    expect(applied.touched).toContain("vpc");
  });

  test("refuses a parent that isn't a container, or one that holds nothing", () => {
    expect(() => applyOperation(sample(), { op: "auto_layout", parentId: "api" })).toThrow('auto_layout: "api" is a box; give a container\'s id');
    const empty = applyChecked(sample(), { op: "add_node", id: "empty", kind: "container", x: 0, y: 900 }).document;
    expect(() => applyOperation(empty, { op: "auto_layout", parentId: "empty" })).toThrow('auto_layout: "empty" holds no nodes to lay out.');
  });
});

describe("replace_board and import_excalidraw", () => {
  test("replace_board swaps the whole board, and undo swaps it back", () => {
    const applied = applyChecked(sample(), { op: "replace_board", board: { schemaVersion: 1, title: "New", nodes: [{ id: "x", kind: "text", x: 0, y: 0, width: 10, height: 10, label: "Hi" }], edges: [] } });
    expect(applied.document.title).toBe("New");
    expect(applied.touched).toEqual(["x"]);
    expect(() => applyOperation(sample(), { op: "replace_board", board: { schemaVersion: 1, nodes: "x" } })).toThrow("replace_board: board: nodes must be a list.");
  });

  test("import_excalidraw replaces the board's nodes and edges, keeping its title", () => {
    const drawing = exportToExcalidraw(sample());
    const applied = applyChecked(board({ title: "Mine", nodes: [{ id: "old", kind: "box", x: 0, y: 0, width: 1, height: 1 }] }), { op: "import_excalidraw", excalidraw: drawing });
    expect(applied.document.title).toBe("Mine");
    expect(ids(applied.document)).toEqual(ids(sample()));
    expect(applied.summary).toBe("Replaced the board with 6 nodes and 3 edges from Excalidraw");
    expect(applied.inverse).toMatchObject({ op: "replace_board" });
  });

  test("import_excalidraw adds to the board with fresh ids, taking the drawing as an object too", () => {
    const applied = applyChecked(sample(), { op: "import_excalidraw", excalidraw: JSON.parse(exportToExcalidraw(sample())), mode: "add" });
    expect(applied.document.nodes).toHaveLength(12);
    expect(nodeOf(applied.document, "api-gateway")).toMatchObject({ parentId: "vpc-2" });
    expect(edgeOf(applied.document, "api-gateway-to-postgres")).toMatchObject({ from: { nodeId: "api-gateway" }, to: { nodeId: "postgres", port: "left" } });
    expect(applied.summary).toBe("Added 6 nodes and 3 edges from Excalidraw");
  });

  test("import_excalidraw refuses what isn't a drawing", () => {
    expect(() => applyOperation(sample(), { op: "import_excalidraw", excalidraw: "{ nope" })).toThrow("The Excalidraw drawing isn't valid JSON");
    expect(() => applyOperation(sample(), { op: "import_excalidraw", excalidraw: { type: "excalidraw" } })).toThrow('it needs an "elements" list');
    expect(() => applyOperation(sample(), { op: "import_excalidraw", excalidraw: "{}", mode: "merge" })).toThrow('mode must be "replace"');
  });
});

describe("any operation", () => {
  test("refuses an unknown operation, listing the operations", () => {
    expect(() => applyOperation(sample(), { op: "add_box" })).toThrow('There is no operation "add_box". Blueprint\'s operations: set_meta, add_node, update_node, move_nodes');
    expect(() => applyOperation(sample(), "add_node")).toThrow('An operation is an object with an "op"');
    expect(() => applyOperation(sample(), { op: "toString" })).toThrow('There is no operation "toString"');
  });
});
