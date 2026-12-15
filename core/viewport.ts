import type { Rect } from "./geometry.ts";
import type { Point, Viewport } from "./model.ts";

/**
 * How the canvas looks at a board: `x`,`y` is the board point at the canvas's top-left corner and `zoom` how many
 * screen pixels a board pixel takes.
 */
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
/** The zooms the toolbar's + and − step through. */
export const ZOOM_STEPS = [0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4];
/** Room left around the board's content when fitting it. */
export const FIT_PADDING = 48;

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

export const toBoard = (view: Viewport, screen: Point): Point => ({ x: view.x + screen.x / view.zoom, y: view.y + screen.y / view.zoom });

export const toScreen = (view: Viewport, board: Point): Point => ({ x: (board.x - view.x) * view.zoom, y: (board.y - view.y) * view.zoom });

/** The viewport at `zoom` that keeps the board point under `screen` where it is. */
export function zoomAround(view: Viewport, screen: Point, zoom: number): Viewport {
  const next = clampZoom(zoom);
  const held = toBoard(view, screen);
  return { x: held.x - screen.x / next, y: held.y - screen.y / next, zoom: next };
}

/** The next zoom step in (`1`) or out (`-1`) from `zoom`. */
export function steppedZoom(zoom: number, direction: 1 | -1): number {
  const tolerance = 0.001;
  const next = direction > 0 ? ZOOM_STEPS.find((step) => step > zoom + tolerance) : [...ZOOM_STEPS].reverse().find((step) => step < zoom - tolerance);
  return next ?? (direction > 0 ? MAX_ZOOM : MIN_ZOOM);
}

/** How much a wheel turn with ⌘ or Ctrl held (a trackpad pinch sends the same) zooms: one notch is about 25 %. */
export function wheelZoomFactor(deltaY: number): number {
  return Math.exp(-Math.max(-25, Math.min(25, deltaY)) * 0.01);
}

/** The viewport that shows `bounds` whole in a canvas of `size`, centred, never closer than 100 %. */
export function fitViewport(bounds: Rect | null, size: { width: number; height: number }, padding = FIT_PADDING): Viewport {
  if (!bounds || size.width <= 0 || size.height <= 0) return { x: -padding, y: -padding, zoom: 1 };
  const zoom = clampZoom(Math.min((size.width - 2 * padding) / Math.max(bounds.width, 1), (size.height - 2 * padding) / Math.max(bounds.height, 1), 1));
  return {
    x: bounds.x + bounds.width / 2 - size.width / 2 / zoom,
    y: bounds.y + bounds.height / 2 - size.height / 2 / zoom,
    zoom,
  };
}

/** The board area the canvas shows. */
export const visibleRect = (view: Viewport, size: { width: number; height: number }): Rect => ({ x: view.x, y: view.y, width: size.width / view.zoom, height: size.height / view.zoom });

/** The most boards whose view the canvas remembers; the least recently looked at is forgotten first. */
export const VIEWS_REMEMBERED = 40;

export type RememberedViews = [file: string, view: Viewport][];

const isViewport = (value: unknown): value is Viewport =>
  typeof value === "object" && value !== null && ["x", "y", "zoom"].every((key) => Number.isFinite((value as Record<string, unknown>)[key])) && (value as Viewport).zoom > 0;

/** What storage holds, read leniently: anything that isn't a list of [file, viewport] reads as nothing remembered. */
export function parseViews(text: string | null): RememberedViews {
  try {
    const parsed: unknown = JSON.parse(text ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is [string, Viewport] => Array.isArray(entry) && typeof entry[0] === "string" && isViewport(entry[1]));
  } catch {
    return [];
  }
}

/** The views with this board's first, rounded so that storage stays small. */
export function rememberView(views: RememberedViews, file: string, view: Viewport): RememberedViews {
  const rounded: Viewport = { x: Math.round(view.x * 10) / 10, y: Math.round(view.y * 10) / 10, zoom: Math.round(view.zoom * 10000) / 10000 };
  return [[file, rounded] as [string, Viewport], ...views.filter(([other]) => other !== file)].slice(0, VIEWS_REMEMBERED);
}

export const viewOf = (views: RememberedViews, file: string) => views.find(([other]) => other === file)?.[1];
