import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { BoardEdge, BoardNode } from "../core/model.ts";
import { BoardScene } from "../view/board/BoardScene.tsx";
import { layoutScene } from "../view/board/layout.ts";
import type { BoardDecorations } from "../view/board/types.ts";
import { sample } from "./helpers.ts";

const removedCache: BoardNode = { id: "cache", kind: "box", shape: "rect", x: 320, y: 400, width: 160, height: 80, label: "Cache" };
const removedEdge: BoardEdge = { id: "api-cache", from: { nodeId: "api" }, to: { nodeId: "cache" }, label: "reads", routing: "orthogonal", arrowStart: "none", arrowEnd: "arrow" };

const comparison: BoardDecorations = {
  items: new Map([
    ["api", { tone: "modified", title: "Label changed" }],
    ["note", { tone: "added" }],
    ["user-api", { tone: "added" }],
    ["cache", { tone: "removed" }],
    ["api-cache", { tone: "removed" }],
  ]),
  ghosts: { nodes: [removedCache], edges: [removedEdge] },
};

describe("the scene's layout", () => {
  test("a ghost edge is laid out between a node on the board and a ghost node", () => {
    const layout = layoutScene(sample(), {}, comparison);
    const ghost = layout.ghostEdges.get("api-cache")!;
    expect(ghost.points.at(-1)).toEqual({ x: 400, y: 400 });
    expect(layout.edges.has("api-cache")).toBe(false);
    expect(layout.rectOf("cache")).toBeUndefined();
  });

  test("a ghost edge to a node that is neither on the board nor a ghost is left out", () => {
    const layout = layoutScene(sample(), {}, { ghosts: { nodes: [], edges: [removedEdge] } });
    expect(layout.ghostEdges.size).toBe(0);
  });

  test("an edge's bends come along when a drag moves both its ends by the same amount", () => {
    const board = sample();
    const shiftedRight = (id: string) => {
      const node = board.nodes.find((candidate) => candidate.id === id)!;
      return [id, { ...node, x: node.x + 20 }] as const;
    };
    const layout = layoutScene(board, { rects: new Map([shiftedRight("api"), shiftedRight("pg")]) });
    expect(layout.edges.get("api-pg")!.points).toContainEqual({ x: 280, y: 120 });
  });
});

describe("the scene's decorations", () => {
  const saved = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };

  beforeAll(() => {
    // Text is measured with a canvas the page gives; without a page the measure falls back to an estimate.
    Object.assign(globalThis, {
      document: { documentElement: {}, createElement: () => ({ getContext: () => null }) },
      getComputedStyle: () => ({ getPropertyValue: () => "" }),
    });
  });

  afterAll(() => {
    Object.assign(globalThis, saved);
  });

  const render = (decorations?: BoardDecorations) => {
    const board = sample();
    const markup = renderToStaticMarkup(createElement("svg", null, createElement(BoardScene, { board, layout: layoutScene(board, {}, decorations), selection: new Set<string>(), decorations })));
    return new Markup(markup);
  };

  test("each decorated node and edge carries its tone, and ghosts draw with their own ids, out of the way of the board's", () => {
    const scene = render(comparison);
    expect(scene.classesOf('data-node-id="api"')).toContain("deco-modified");
    expect(scene.classesOf('data-node-id="note"')).toContain("deco-added");
    expect(scene.classesOf('data-edge-id="user-api"')).toContain("deco-added");
    expect(scene.classesOf('data-node-id="pg"').filter((name) => name.startsWith("deco-"))).toEqual([]);
    expect(scene.classesOf('data-ghost-id="cache"')).toEqual(expect.arrayContaining(["bp-ghost", "deco-removed"]));
    expect(scene.classesOf('data-ghost-id="api-cache"')).toEqual(expect.arrayContaining(["bp-ghost", "deco-removed"]));
    expect(scene.markup).not.toContain('data-node-id="cache"');
    expect(scene.markup).not.toContain('data-edge-id="api-cache"');
  });

  test("without decorations nothing is toned or ghosted", () => {
    const scene = render();
    expect(scene.markup).not.toContain("deco-");
    expect(scene.markup).not.toContain("data-ghost-id");
  });
});

/** Rendered markup, read just enough to find an element's classes by an attribute it has. */
class Markup {
  constructor(readonly markup: string) {}

  classesOf(attribute: string): string[] {
    const tag = this.markup.match(new RegExp(`<[^>]*${attribute}[^>]*>`))?.[0];
    if (!tag) throw new Error(`No element with ${attribute}`);
    return tag.match(/class="([^"]*)"/)?.[1]?.split(" ") ?? [];
  }
}
