import { useEffect, useMemo, useState } from "react";
import { workspacePathToRelative } from "../core/paths.ts";
import type { MiradorBridge } from "../mirador/api.ts";
import type { FileContent } from "./board/types.ts";

/** Files bigger than this show a note instead of their lines: a card shows a few lines, not a whole bundle. */
const LARGEST_READ = 2 * 1024 * 1024;

/**
 * The files the board's file cards show, read through `mirador.readFile` once each and read again when the
 * workspace's files change. A file read again keeps showing what it had until the new content comes.
 */
export class FileContents {
  private contents = new Map<string, FileContent>();
  private reads = new Map<string, number>();
  private listeners = new Set<() => void>();

  /** `boardFile` is the open board's file: workspace paths are read relative to its folder. */
  constructor(
    private readFile: MiradorBridge["readFile"],
    private boardFile: string | undefined,
  ) {}

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  get(filePath: string): FileContent {
    const known = this.contents.get(filePath);
    if (known) return known;
    const loading: FileContent = { state: "loading" };
    this.contents.set(filePath, loading);
    void this.read(filePath);
    return loading;
  }

  /** Reads every file shown again. */
  refresh() {
    for (const path of this.contents.keys()) void this.read(path);
  }

  private async read(filePath: string) {
    const run = (this.reads.get(filePath) ?? 0) + 1;
    this.reads.set(filePath, run);
    let next: FileContent;
    try {
      const blob = await this.readFile(workspacePathToRelative(this.boardFile, filePath));
      next = blob.size > LARGEST_READ ? { state: "missing", message: `${filePath} is too big to preview.` } : { state: "loaded", text: await blob.text() };
    } catch (error) {
      next = { state: "missing", message: `Can't read ${filePath}: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (this.reads.get(filePath) !== run || !this.contents.has(filePath)) return;
    if (JSON.stringify(this.contents.get(filePath)) === JSON.stringify(next)) return;
    this.contents.set(filePath, next);
    this.changed();
  }

  private changed() {
    for (const listener of this.listeners) listener();
  }
}

/** The file contents for the open board, and a function the canvas asks them from that changes whenever one arrives. */
export function useFileContents(mirador: Pick<MiradorBridge, "readFile" | "onFiles">, boardFile: string | undefined) {
  const contents = useMemo(() => new FileContents((path) => mirador.readFile(path), boardFile), [mirador, boardFile]);
  const [version, setVersion] = useState(0);
  useEffect(() => contents.subscribe(() => setVersion((value) => value + 1)), [contents]);
  useEffect(() => mirador.onFiles(() => contents.refresh()), [mirador, contents]);
  return useMemo(() => {
    void version;
    return (filePath: string) => contents.get(filePath);
  }, [contents, version]);
}

export interface WorkspaceFiles {
  files: string[];
  truncated: boolean;
  error: string | null;
  loaded: boolean;
}

/** The workspace's files, listed again whenever they may have changed; a listing overtaken by a later one is dropped. */
export function useWorkspaceFiles(mirador: Pick<MiradorBridge, "listFiles" | "onFiles">): WorkspaceFiles {
  const [listing, setListing] = useState<WorkspaceFiles>({ files: [], truncated: false, error: null, loaded: false });
  useEffect(() => {
    let run = 0;
    const load = async () => {
      const mine = ++run;
      try {
        const { files, truncated } = await mirador.listFiles();
        if (mine === run) setListing({ files, truncated, error: null, loaded: true });
      } catch (error) {
        if (mine === run) setListing((previous) => ({ ...previous, error: error instanceof Error ? error.message : String(error), loaded: true }));
      }
    };
    void load();
    const stop = mirador.onFiles(() => void load());
    return () => {
      run++;
      stop();
    };
  }, [mirador]);
  return listing;
}
