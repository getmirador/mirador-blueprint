import { describe, expect, test } from "bun:test";
import { fitViewport, MAX_ZOOM, MIN_ZOOM, parseViews, rememberView, steppedZoom, toBoard, toScreen, viewOf, VIEWS_REMEMBERED, wheelZoomFactor, zoomAround } from "../core/viewport.ts";

describe("the viewport", () => {
  test("board and screen points convert both ways", () => {
    const view = { x: 100, y: -50, zoom: 2 };
    expect(toBoard(view, { x: 40, y: 20 })).toEqual({ x: 120, y: -40 });
    expect(toScreen(view, { x: 120, y: -40 })).toEqual({ x: 40, y: 20 });
  });

  test("zooming holds the board point under the cursor, within the zoom's limits", () => {
    const view = { x: 10, y: 20, zoom: 1 };
    const cursor = { x: 300, y: 200 };
    const zoomed = zoomAround(view, cursor, 2);
    expect(zoomed.zoom).toBe(2);
    expect(toBoard(zoomed, cursor)).toEqual(toBoard(view, cursor));
    expect(zoomAround(view, cursor, 100).zoom).toBe(MAX_ZOOM);
    expect(zoomAround(view, cursor, 0.001).zoom).toBe(MIN_ZOOM);
  });

  test("the toolbar steps through set zooms", () => {
    expect(steppedZoom(1, 1)).toBe(1.25);
    expect(steppedZoom(1, -1)).toBe(0.8);
    expect(steppedZoom(0.9, -1)).toBe(0.8);
    expect(steppedZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
    expect(steppedZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
  });

  test("a wheel notch zooms by a bounded factor, in for up, out for down", () => {
    expect(wheelZoomFactor(-100)).toBeCloseTo(Math.exp(0.25));
    expect(wheelZoomFactor(100)).toBeCloseTo(Math.exp(-0.25));
    expect(wheelZoomFactor(-2)).toBeCloseTo(Math.exp(0.02));
  });

  test("fit centres the content and never zooms past 100%", () => {
    expect(fitViewport({ x: 0, y: 0, width: 200, height: 100 }, { width: 1000, height: 600 }, 50)).toEqual({ x: -400, y: -250, zoom: 1 });
    const wide = fitViewport({ x: 0, y: 0, width: 1800, height: 200 }, { width: 1000, height: 600 }, 50);
    expect(wide.zoom).toBe(0.5);
    expect(toBoard(wide, { x: 500, y: 300 })).toEqual({ x: 900, y: 100 });
    expect(fitViewport(null, { width: 1000, height: 600 }, 50)).toEqual({ x: -50, y: -50, zoom: 1 });
  });
});

describe("remembered views", () => {
  test("the latest board's view comes first, rounded, and the oldest are forgotten", () => {
    let views = parseViews(null);
    for (let index = 0; index < VIEWS_REMEMBERED + 3; index++) views = rememberView(views, `b${index}.board.json`, { x: index + 0.123, y: 1, zoom: 1 });
    views = rememberView(views, "b5.board.json", { x: 1.26, y: 2, zoom: 0.333333 });
    expect(views).toHaveLength(VIEWS_REMEMBERED);
    expect(views[0]).toEqual(["b5.board.json", { x: 1.3, y: 2, zoom: 0.3333 }]);
    expect(viewOf(views, "b0.board.json")).toBeUndefined();
    expect(viewOf(views, "b42.board.json")).toEqual({ x: 42.1, y: 1, zoom: 1 });
  });

  test("whatever storage holds that isn't a list of views reads as none", () => {
    expect(parseViews("not json")).toEqual([]);
    expect(parseViews('{"a":1}')).toEqual([]);
    expect(parseViews('[["a.board.json",{"x":1,"y":2,"zoom":0}],["b.board.json",{"x":1,"y":2,"zoom":1}],[3]]')).toEqual([["b.board.json", { x: 1, y: 2, zoom: 1 }]]);
  });
});
