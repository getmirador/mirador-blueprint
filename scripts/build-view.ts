import { join } from "node:path";

const repo = join(import.meta.dir, "..");

/**
 * Bundles the view into `<outdir>/view.js`. Mirador loads the view from its assets origin into a sandboxed frame,
 * whose opaque origin makes WebKit hide every error's message; so view.js holds the bundle as text and runs it from a
 * blob: URL of the frame's own origin, where errors say what they are.
 */
export async function buildView(outdir: string) {
  const result = await Bun.build({
    entrypoints: [join(repo, "view", "main.tsx")],
    target: "browser",
    format: "esm",
    minify: true,
    splitting: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!result.success) throw new Error(`Building the view failed:\n${result.logs.join("\n")}`);
  if (result.outputs.length !== 1) throw new Error(`Expected one output file, got ${result.outputs.map(({ path }) => path).join(", ")}`);
  const bundle = await result.outputs[0]!.text();
  const loader = `const code = ${JSON.stringify(bundle)};\nimport(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));\n`;
  const path = join(outdir, "view.js");
  await Bun.write(path, loader);
  return { path, size: Buffer.byteLength(loader) };
}

if (import.meta.main) {
  const { path, size } = await buildView(join(repo, "dist"));
  console.log(`${path}: ${(size / 1024).toFixed(1)} KB`);
}
