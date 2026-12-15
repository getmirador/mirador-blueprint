import { join } from "node:path";

const repo = join(import.meta.dir, "..");

/** Each view Blueprint ships: the app's, and the canvas plugin's room tab. plugin.json names their files. */
export const VIEWS = [
  { entry: "view/main.tsx", file: "view.js" },
  { entry: "view/room-main.tsx", file: "room-view.js" },
] as const;

/**
 * Bundles a view into `<outdir>/<file>`. Mirador loads a view from its assets origin into a sandboxed frame, whose
 * opaque origin makes WebKit hide every error's message; so the file holds the bundle as text and runs it from a blob:
 * URL of the frame's own origin, where errors say what they are.
 */
async function buildOne(entry: string, path: string) {
  const result = await Bun.build({
    entrypoints: [join(repo, entry)],
    target: "browser",
    format: "esm",
    minify: true,
    splitting: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!result.success) throw new Error(`Building ${entry} failed:\n${result.logs.join("\n")}`);
  if (result.outputs.length !== 1) throw new Error(`Expected one output file for ${entry}, got ${result.outputs.map((output) => output.path).join(", ")}`);
  const bundle = await result.outputs[0]!.text();
  const loader = `const code = ${JSON.stringify(bundle)};\nimport(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));\n`;
  await Bun.write(path, loader);
  return { path, size: Buffer.byteLength(loader) };
}

/** Builds every view into `outdir`. */
export const buildViews = (outdir: string) => Promise.all(VIEWS.map(({ entry, file }) => buildOne(entry, join(outdir, file))));

if (import.meta.main) {
  for (const { path, size } of await buildViews(join(repo, "dist"))) console.log(`${path}: ${(size / 1024).toFixed(1)} KB`);
}
