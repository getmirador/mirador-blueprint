import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { serializeBoard } from "../core/document.ts";
import { importFromExcalidraw } from "../core/excalidraw.ts";
import { emptyBoard, type BoardDocument } from "../core/model.ts";
import host, { excalidrawFileFor } from "../host.ts";
import type { AppTaskContext } from "../mirador/api.ts";
import { sample } from "./helpers.ts";

const agent = { kind: "agent", conversationId: "c1", turnSeq: 3 } as const;

describe("the host module", () => {
  test("has what Mirador calls, and no documentFor: a .board.json is Blueprint's own document", () => {
    for (const name of ["parse", "serialize", "apply", "describe", "create"] as const) expect(typeof host[name]).toBe("function");
    expect(host.documentFor).toBeUndefined();
    expect(Object.keys(host.tasks ?? {})).toEqual(["export_excalidraw"]);
  });

  test("create, parse and serialize: a new board, and a blank file read as one", () => {
    expect(host.create!()).toEqual(emptyBoard());
    expect(host.parse("\n")).toEqual(emptyBoard());
    const text = host.serialize(sample());
    expect(host.serialize(host.parse(text))).toBe(text);
  });

  test("apply takes an agent's operation and returns the change, its undo and what it touched", () => {
    const applied = host.apply(sample(), { op: "add_node", id: "cache", label: "Cache", x: 0, y: 400 }, agent);
    expect(applied).toMatchObject({ summary: "Added box “Cache” (cache)", touched: ["cache"], inverse: { op: "delete_nodes", ids: ["cache"] } });
    expect(() => host.apply(sample(), { op: "nope" }, agent)).toThrow('There is no operation "nope"');
  });

  test("describe gives the board in words", () => {
    expect(host.describe(sample())).toContain("- api rounded box “API Gateway” @(40,80) 160×80; #edge");
  });
});

describe("the export_excalidraw task", () => {
  let folder: string | undefined;
  afterEach(async () => {
    if (folder) await rm(folder, { recursive: true, force: true });
  });

  function contextFor(document: BoardDocument, documentFolder: string): AppTaskContext<BoardDocument> {
    return {
      document,
      file: (path) => {
        const absolute = resolve(documentFolder, path);
        if (relative(documentFolder, absolute).startsWith("..")) throw new Error(`${path} is outside the document's folder.`);
        return absolute;
      },
      documentFolder,
      workspaceFolder: documentFolder,
      pluginFolder: join(import.meta.dir, ".."),
      author: agent,
      apply: () => Promise.reject(new Error("the export applies nothing")),
      progress: () => {},
      signal: new AbortController().signal,
    };
  }

  test("writes <title>.excalidraw next to the board, which imports back as the same board", async () => {
    folder = await mkdtemp(join(tmpdir(), "blueprint-"));
    const summary = await host.tasks!.export_excalidraw!.run(contextFor(sample(), folder));
    expect(summary).toBe("Wrote payments.excalidraw next to the board: 6 nodes and 3 edges. Open it at excalidraw.com, or import it back with the import_excalidraw operation.");
    const written = await readFile(join(folder, "payments.excalidraw"), "utf8");
    expect(JSON.parse(written)).toMatchObject({ type: "excalidraw", version: 2, source: "mirador-blueprint" });
    expect(serializeBoard(importFromExcalidraw(written))).toBe(serializeBoard(sample()));
  });

  test("names the file after the title, or board.excalidraw for a title with no letters", () => {
    expect(excalidrawFileFor({ ...emptyBoard(), title: "Checkout — v2 (draft)" })).toBe("checkout-v2-draft.excalidraw");
    expect(excalidrawFileFor({ ...emptyBoard(), title: "!!!" })).toBe("board.excalidraw");
  });
});
