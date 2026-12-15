import type { BoardDocument } from "./model.ts";

const SLUG_LENGTH = 48;

/** "API Gateway (v2)" → "api-gateway-v2": lowercase letters and digits joined by dashes; empty when nothing is left. */
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_LENGTH)
    .replace(/-+$/, "");
}

export const takenIds = (board: BoardDocument) => new Set([...board.nodes, ...board.edges].map(({ id }) => id));

/** `base` itself when it is free, else the first free `base-2`, `base-3`, …: the same board always gives the same id. */
export function uniqueId(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix++) {
    const candidate = `${base}-${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}
