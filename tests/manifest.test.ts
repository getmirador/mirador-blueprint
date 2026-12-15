import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describeBoard } from "../core/describe.ts";
import { emptyBoard } from "../core/model.ts";
import { applyOperation, OPERATION_NAMES } from "../core/ops.ts";
import type { PluginManifest } from "../mirador/api.ts";
import { VIEWS } from "../scripts/build-view.ts";

const root = join(import.meta.dir, "..");
const manifest = (await Bun.file(join(root, "plugin.json")).json()) as PluginManifest;

test("plugin.json describes an API 36 app and canvas plugin for chosen workspaces, which posts in rooms", () => {
  expect(manifest).toMatchObject({
    name: "blueprint",
    title: "Blueprint",
    api: 36,
    scope: "workspace",
    defaultWorkspaces: "chosen",
    icon: "icon.svg",
    guide: "guide.md",
    app: { host: "host.ts", view: "dist/view.js" },
    canvas: { host: "canvas-host.ts", view: "dist/room-view.js" },
    postsInRooms: true,
    build: "bun install --frozen-lockfile && bun run build",
  });
  expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(manifest.tagline!.length).toBeLessThanOrEqual(120);
  expect(manifest.description!.length).toBeGreaterThan(manifest.tagline!.length);
  for (const file of [manifest.icon!, manifest.guide!, manifest.app.host, manifest.canvas!.host]) expect(existsSync(join(root, file))).toBe(true);
});

test("the build writes the views plugin.json names, from entries that exist", () => {
  expect(VIEWS.map(({ file }) => `dist/${file}`)).toEqual([manifest.app.view, manifest.canvas!.view]);
  for (const { entry } of VIEWS) expect(existsSync(join(root, entry))).toBe(true);
});

test("the guide shows every operation and the export task", async () => {
  const guide = await Bun.file(join(root, "guide.md")).text();
  for (const name of [...OPERATION_NAMES, "export_excalidraw"]) expect(guide).toContain(`"${name}"`);
});

test("the icon is a 64×64 SVG", async () => {
  expect(await Bun.file(join(root, "icon.svg")).text()).toContain('viewBox="0 0 64 64"');
});

test("the guide's batch example builds a board with nothing to warn of", async () => {
  const guide = await Bun.file(join(root, "guide.md")).text();
  const example = guide.match(/```json\n([\s\S]*?)\n```/)![1]!;
  const { document, touched } = applyOperation(emptyBoard(), JSON.parse(example));
  expect(touched).toHaveLength(8);
  expect(describeBoard(document)).not.toContain("Warnings:");
});
