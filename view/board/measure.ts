import type { Measure } from "../../core/text.ts";

const FALLBACK_FAMILY = 'system-ui, -apple-system, "Segoe UI", sans-serif';
const MONO_FAMILY = 'ui-monospace, "SF Mono", Menlo, monospace';

let context: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();
const families = new Map<string, string>();

/** The font family a CSS custom property names, as the page has it; the canvas can't read custom properties itself. */
function familyOf(property: string, fallback: string): string {
  const known = families.get(property);
  if (known) return known;
  const family = getComputedStyle(document.documentElement).getPropertyValue(property).trim() || fallback;
  families.set(property, family);
  return family;
}

/** Measures text as the canvas draws it in the board's font, at `size` board pixels; remembered, since boards redraw often. */
export function measureFor(size: number, weight = 400, mono = false): Measure {
  const family = mono ? familyOf("--mirador-mono", MONO_FAMILY) : familyOf("--mirador-font", FALLBACK_FAMILY);
  const font = `${weight} ${size}px ${family}`;
  return (text) => {
    const key = `${font}\u0000${text}`;
    const known = widths.get(key);
    if (known !== undefined) return known;
    if (context === undefined) context = document.createElement("canvas").getContext("2d");
    let width = text.length * size * 0.56;
    if (context) {
      context.font = font;
      width = context.measureText(text).width;
    }
    if (widths.size > 20000) widths.clear();
    widths.set(key, width);
    return width;
  };
}
