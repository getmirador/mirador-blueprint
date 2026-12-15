import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { diffBoards, type BoardDiff } from "../core/diff.ts";
import { parseBoard } from "../core/document.ts";
import type { BoardDocument } from "../core/model.ts";
import type { GitRefs, MiradorBridge } from "../mirador/api.ts";

export const DIFF_REF_KEY = "blueprint:diff-ref";
export const OFF = "off";
/** Baselines kept, by commit (or ref and git change) and file; the one used longest ago goes first. */
const MAX_BASELINES = 16;
const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
/** As Mirador checks a ref a view names: no space, ":" or control character, and no leading "-". */
const VIEWABLE_REF = /^[^\s:\\\x00-\x1f\x7f]+$/;

export const isViewableRef = (ref: string) => ref !== "" && !ref.startsWith("-") && VIEWABLE_REF.test(ref);

/** Where git reads the baseline (`read`), and what it is kept under (`key`): the same key, the same file content. */
export interface BaselineSource {
  read: string;
  key: string;
  /** The commit, when the view knows it without asking git. */
  commit: string | null;
}

/**
 * HEAD and tags are read at the commit they name, so their baseline is kept until they move; a full SHA names one
 * commit forever. Any other ref (a branch, HEAD~1, origin/main) may name another commit after any git change.
 */
export function baselineSource(chosen: string, refs: GitRefs | null | undefined, gitChanges: number): BaselineSource | null {
  if (!refs || refs.head === null || chosen === OFF) return null;
  if (chosen === "HEAD") return { read: refs.head, key: refs.head, commit: refs.head };
  const tag = refs.tags.find(({ name }) => name === chosen);
  if (tag) return { read: tag.commit, key: tag.commit, commit: tag.commit };
  if (FULL_SHA.test(chosen)) return { read: chosen, key: chosen.toLowerCase(), commit: chosen.toLowerCase() };
  return { read: chosen, key: `${chosen}@${gitChanges}`, commit: null };
}

/** The texts of boards at refs, as promises, so two asks for one share a read; a failed read is tried again next time. */
class BaselineCache {
  private kept = new Map<string, Promise<string | null>>();

  constructor(private readFileAt: (ref: string, path: string) => Promise<Blob | null>) {}

  read({ read, key }: BaselineSource, file: string): Promise<string | null> {
    const id = `${key}\0${file}`;
    const known = this.kept.get(id);
    if (known) {
      this.kept.delete(id);
      this.kept.set(id, known);
      return known;
    }
    if (this.kept.size >= MAX_BASELINES) this.kept.delete(this.kept.keys().next().value!);
    const reading = this.readFileAt(read, file).then((blob) => (blob === null ? null : blob.text()));
    this.kept.set(id, reading);
    reading.catch(() => {
      if (this.kept.get(id) === reading) this.kept.delete(id);
    });
    return reading;
  }
}

type Baseline = { state: "read"; board: BoardDocument | null } | { state: "failed"; problem: "missing-ref" | "invalid" | "unreadable"; message: string };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function parsedBaseline(text: string | null): Baseline {
  if (text === null) return { state: "read", board: null };
  try {
    return { state: "read", board: parseBoard(text) };
  } catch (error) {
    return { state: "failed", problem: "invalid", message: messageOf(error) };
  }
}

/** Mirador refuses a ref that names no commit, or that a view may not name, with these words. */
const failedBaseline = (error: unknown): Baseline => {
  const message = messageOf(error);
  return { state: "failed", problem: /isn't a commit|isn't a git ref/.test(message) ? "missing-ref" : "unreadable", message };
};

function problemText(baseline: Extract<Baseline, { state: "failed" }>, ref: string, file: string): string {
  switch (baseline.problem) {
    case "missing-ref":
      return `Ref '${ref}' not found`;
    case "invalid":
      return `The board at ${ref} can't be read: ${baseline.message}`;
    case "unreadable":
      return `${file} can't be read at ${ref}: ${baseline.message}`;
  }
}

export type DiffStatus =
  | { state: "off" }
  | { state: "loading" }
  | { state: "ready"; diff: BoardDiff }
  | { state: "failed"; message: string };

export interface GitDiff {
  /** Whether the workspace is a git repository with a commit: Compare shows only then. */
  available: boolean;
  refs: GitRefs | null;
  /** The ref compared with, as the user named it (HEAD, a tag, a branch, a SHA), or OFF. */
  chosen: string;
  choose(ref: string): void;
  /** The commit the chosen ref names, when known without asking git. */
  commit: string | null;
  status: DiffStatus;
  showRemoved: boolean;
  setShowRemoved(show: boolean): void;
}

/**
 * Compares the open board with what its file was at a git ref the user chose, kept in the app's storage. The baseline
 * is read once per commit and file and the comparison follows every edit; refs are read again when git says HEAD or
 * the tags moved. A read for a board or ref no longer shown is dropped.
 */
export function useGitDiff(mirador: MiradorBridge<BoardDocument>, file: string | undefined, board: BoardDocument | undefined): GitDiff {
  const [refs, setRefs] = useState<GitRefs | null | undefined>(undefined);
  const [gitChanges, setGitChanges] = useState(0);
  const [chosen, setChosen] = useState(() => mirador.storage.getItem(DIFF_REF_KEY) ?? OFF);
  const [showRemoved, setShowRemoved] = useState(true);
  const [result, setResult] = useState<{ target: string; baseline: Baseline } | null>(null);
  const cache = useMemo(() => new BaselineCache((ref, path) => mirador.readFileAt(ref, path)), [mirador]);
  const run = useRef(0);

  useEffect(() => {
    let live = true;
    let asked = 0;
    const readRefs = () => {
      const ask = ++asked;
      const answer = (found: GitRefs | null) => live && ask === asked && setRefs(found && found.head !== null ? found : null);
      mirador.gitRefs().then(answer, () => answer(null));
    };
    readRefs();
    const stop = mirador.onGitChange(() => {
      setGitChanges((count) => count + 1);
      readRefs();
    });
    return () => {
      live = false;
      stop();
    };
  }, [mirador]);

  const source = baselineSource(chosen, refs, gitChanges);
  const target = `${chosen}\0${file ?? ""}`;

  // Every git change compares again: a kept baseline comes back at once, and one that failed to read is read again.
  useEffect(() => {
    if (!source || file === undefined) return;
    const id = ++run.current;
    cache.read(source, file).then(
      (text) => id === run.current && setResult({ target, baseline: parsedBaseline(text) }),
      (error) => id === run.current && setResult({ target, baseline: failedBaseline(error) }),
    );
    return () => {
      run.current++;
    };
  }, [cache, source?.read, source?.key, file, target, gitChanges]);

  const baseline = source && result?.target === target ? result.baseline : null;
  const diff = useMemo(() => (baseline?.state === "read" && board ? diffBoards(baseline.board, board) : null), [baseline, board]);

  const status: DiffStatus = !source ? { state: "off" } : diff ? { state: "ready", diff } : baseline?.state === "failed" ? { state: "failed", message: problemText(baseline, chosen, file ?? "The board") } : { state: "loading" };

  const choose = useCallback(
    (ref: string) => {
      setChosen(ref);
      try {
        mirador.storage.setItem(DIFF_REF_KEY, ref);
      } catch {
        // The storage is full: the choice holds until the view reloads.
      }
    },
    [mirador],
  );

  return { available: !!refs, refs: refs ?? null, chosen, choose, commit: source?.commit ?? null, status, showRemoved, setShowRemoved };
}
