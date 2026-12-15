import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { FileNode } from "../core/model.ts";
import { BOARD_SUFFIX, isBoardFile } from "../core/paths.ts";
import type { FileContent } from "../view/board/types.ts";

/** Folders a walk of the workspace never enters, besides hidden ones and symlinks. */
const SKIPPED_FOLDERS = new Set(["node_modules", "dist"]);
const SECRET_FOLDERS_AND_FILES = new Set([".git", ".ssh", ".aws", ".gnupg", ".npmrc", ".netrc", ".pypirc"]);
const KEY_MATERIAL = /\.(pem|key|p12|pfx|jks|keystore)$|^id_(rsa|dsa|ecdsa|ed25519)/i;

/** How many entries a walk looks at before it stops, so a huge workspace doesn't hold Mirador up. */
const WALK_LIMIT = 20_000;
const WALK_DEPTH = 16;
const LISTED_FILES = 5_000;

/** A file card shows at most this many lines in a room, each cut to so many characters. */
export const CARD_LINES = 80;
export const LINE_CHARACTERS = 400;
const LARGEST_PREVIEWED = 2 * 1024 * 1024;
const PREVIEWED_FILES = 50;
const SNIFFED_BYTES = 8_000;

const isSecretPart = (part: string) => part.startsWith(".env") || SECRET_FOLDERS_AND_FILES.has(part) || KEY_MATERIAL.test(part);

/** A workspace path as `a/b/c`, or why a room won't touch it: it leads out, is absolute, or may hold secrets. */
export function checkedWorkspacePath(path: unknown): { path: string } | { problem: string } {
  if (typeof path !== "string" || path.trim() === "") return { problem: "A file path is needed." };
  if (path.length > 1024 || path.includes("\0") || path.includes("\\")) return { problem: `${JSON.stringify(path)} isn't a workspace path.` };
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return { problem: `${path} is absolute: name a file from the workspace's folder.` };
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.length === 0) return { problem: "A file path is needed." };
  if (parts.includes("..")) return { problem: `${path} leads out of the room's workspace.` };
  if (parts.some(isSecretPart)) return { problem: `${path} isn't shown in rooms: it may hold secrets.` };
  return { path: parts.join("/") };
}

const isInside = (root: string, target: string) => target === root || target.startsWith(`${root}${sep}`);

function realRoot(folder: string) {
  try {
    return realpathSync(folder);
  } catch {
    throw new Error(`The room's workspace folder ${folder} can't be reached.`);
  }
}

/** Where a file that isn't there yet would really be: the real path of its nearest folder that exists, then the rest. */
function realPathToBe(target: string) {
  let folder = dirname(target);
  while (!existsSync(folder) && dirname(folder) !== folder) folder = dirname(folder);
  return join(realpathSync(folder), relative(folder, target));
}

/**
 * Where a workspace file really is, checked: inside the workspace's folder after symlinks too, and not a secret there
 * either (a link named notes.txt to .env is refused). The file needn't exist.
 */
export function resolveInWorkspace(folder: string, path: unknown): { path: string; absolute: string } {
  const checked = checkedWorkspacePath(path);
  if ("problem" in checked) throw new Error(checked.problem);
  const root = realRoot(folder);
  const absolute = resolve(root, checked.path);
  const real = existsSync(absolute) ? realpathSync(absolute) : realPathToBe(absolute);
  if (!isInside(root, real)) throw new Error(`${checked.path} leads out of the room's workspace.`);
  const realRelative = relative(root, real).split(sep).join("/");
  if (realRelative !== "" && realRelative.split("/").some(isSecretPart)) throw new Error(`${checked.path} isn't shown in rooms: it may hold secrets.`);
  return { path: checked.path, absolute: real };
}

/** A board's path, checked as any workspace file's and as a board's: it ends in .board.json. */
export function resolveBoardFile(folder: string, path: unknown) {
  const resolved = resolveInWorkspace(folder, path);
  if (!isBoardFile(resolved.path)) throw new Error(`${resolved.path} isn't a board: a board's file ends in ${BOARD_SUFFIX}.`);
  return resolved;
}

/** A name typed for a new board as its file: `architecture` → `architecture.board.json`. */
export function boardFileNamed(typed: string) {
  const name = typed.trim();
  if (isBoardFile(name)) return name;
  if (name.endsWith(".board")) return `${name}.json`;
  return `${name.replace(/\.json$/, "")}${BOARD_SUFFIX}`;
}

/** Makes the folders a new board's file goes in, inside the workspace, and says where the file is. */
export function prepareNewBoard(folder: string, path: unknown) {
  const resolved = resolveBoardFile(folder, path);
  if (existsSync(resolved.absolute)) throw new Error(`${resolved.path} is already there: pick it from the boards, or name another.`);
  mkdirSync(dirname(resolved.absolute), { recursive: true });
  return resolveBoardFile(folder, resolved.path);
}

export interface Listing {
  files: string[];
  truncated: boolean;
}

/** The workspace's files that `keep` takes, sorted: not in hidden folders, node_modules or dist, and never through a symlink. */
function walk(folder: string, keep: (path: string) => boolean, most: number): Listing {
  const root = realRoot(folder);
  const files: string[] = [];
  let looked = 0;
  let truncated = false;
  const visit = (at: string, depth: number) => {
    if (truncated) return;
    if (depth > WALK_DEPTH) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((one, other) => (one.name < other.name ? -1 : one.name > other.name ? 1 : 0))) {
      if (++looked > WALK_LIMIT || files.length >= most) {
        truncated = true;
        return;
      }
      if (entry.name.startsWith(".") || entry.isSymbolicLink() || isSecretPart(entry.name)) continue;
      const path = join(at, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name)) visit(path, depth + 1);
      } else if (entry.isFile()) {
        const name = relative(root, path).split(sep).join("/");
        if (keep(name)) files.push(name);
      }
    }
  };
  visit(root, 0);
  return { files: files.sort(), truncated };
}

export const findBoards = (folder: string): Listing => walk(folder, isBoardFile, LISTED_FILES);

/** The files an editor can pick for a file card. */
export const listWorkspaceFiles = (folder: string): Listing => walk(folder, () => true, LISTED_FILES);

/** The lines a card shows, as `snippetOf` picks them: lineStart to lineEnd, or from lineStart (or 1) on; at most CARD_LINES. */
function linesOf(card: FileNode): [number, number] {
  const first = Math.max(1, card.lineStart ?? 1);
  const last = card.lineEnd !== undefined && card.lineStart !== undefined ? Math.max(first, card.lineEnd) : first + CARD_LINES - 1;
  return [first, Math.min(last, first + CARD_LINES - 1)];
}

const missing = (message: string): FileContent => ({ state: "missing", message });

function isBinary(absolute: string) {
  const sniffed = Buffer.alloc(SNIFFED_BYTES);
  const handle = openSync(absolute, "r");
  try {
    const read = readSync(handle, sniffed, 0, SNIFFED_BYTES, 0);
    return sniffed.subarray(0, read).includes(0);
  } finally {
    closeSync(handle);
  }
}

/**
 * The file a card shows, cut down to the lines the cards on it show: every other line is left blank, so line numbers
 * stay as the file has them and nothing else of it reaches the room.
 */
function previewOf(folder: string, filePath: string, ranges: [number, number][]): FileContent {
  let absolute: string;
  try {
    absolute = resolveInWorkspace(folder, filePath).absolute;
  } catch (error) {
    return missing(error instanceof Error ? error.message : String(error));
  }
  try {
    if (!existsSync(absolute)) return missing(`Can't read ${filePath}: it isn't in the workspace.`);
    const stat = statSync(absolute);
    if (stat.isDirectory()) return missing(`${filePath} is a folder.`);
    if (stat.size > LARGEST_PREVIEWED) return missing(`${filePath} is too big to preview.`);
    if (isBinary(absolute)) return missing(`${filePath} isn't text.`);
    const lines = readFileSync(absolute, "utf8").replace(/\r\n?/g, "\n").split("\n");
    if (lines.at(-1) === "") lines.pop();
    const shown = (line: number) => ranges.some(([first, last]) => line >= first && line <= last);
    const lastShown = Math.min(lines.length, Math.max(...ranges.map(([, last]) => last)));
    const kept = lines.slice(0, lastShown).map((line, index) => (shown(index + 1) ? line.slice(0, LINE_CHARACTERS) : ""));
    return { state: "loaded", text: `${kept.join("\n")}\n` };
  } catch (error) {
    return missing(`Can't read ${filePath}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** What the board's file cards show, by file path; refused, missing and unreadable files say why. */
export function fileContentsFor(folder: string, cards: readonly FileNode[]): Record<string, FileContent> {
  const ranges = new Map<string, [number, number][]>();
  for (const card of cards) ranges.set(card.filePath, [...(ranges.get(card.filePath) ?? []), linesOf(card)]);
  return Object.fromEntries(
    [...ranges].map(([filePath, cardRanges], index) => [
      filePath,
      index < PREVIEWED_FILES ? previewOf(folder, filePath, cardRanges) : missing(`The board has more file cards than a room previews (${PREVIEWED_FILES}).`),
    ]),
  );
}
