/** The folder a workspace path is in, "" for the workspace's root. */
export const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** The last part of a path: `docs/arch.board.json` → `arch.board.json`. */
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

const partsOf = (path: string) => path.split("/").filter((part) => part !== "" && part !== ".");

/**
 * A workspace path (as a file card's `filePath` names it) as `mirador.readFile` takes it: relative to the open board's
 * folder, with `../` leading up towards the workspace's root. A board with no file reads from the root.
 */
export function workspacePathToRelative(boardFile: string | undefined, targetFile: string): string {
  const folder = partsOf(boardFile === undefined ? "" : folderOf(boardFile));
  const target = partsOf(targetFile);
  let shared = 0;
  while (shared < folder.length && shared < target.length - 1 && folder[shared] === target[shared]) shared++;
  return [...folder.slice(shared).map(() => ".."), ...target.slice(shared)].join("/");
}

export const BOARD_SUFFIX = ".board.json";
export const isBoardFile = (path: string) => path.endsWith(BOARD_SUFFIX);
