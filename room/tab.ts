import { createHash } from "node:crypto";
import { existsSync, readFileSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname } from "node:path";
import { diffBoards, diffCounts } from "../core/diff.ts";
import { parseBoard, serializeBoard } from "../core/document.ts";
import { emptyBoard, type BoardDocument, type FileNode } from "../core/model.ts";
import { applyOperation } from "../core/ops.ts";
import { selectionSummary } from "../core/selection.ts";
import { capitalized, listed } from "../core/words.ts";
import type { PluginRoomAgent, PluginRoomAnswerEvent, RoomTabContext } from "../mirador/api.ts";
import type { RoomBoardAction, RoomBoardState, RoomChange, RoomPost } from "./state.ts";
import { boardFileNamed, fileContentsFor, findBoards, listWorkspaceFiles, prepareNewBoard, resolveBoardFile, type Listing } from "./workspace.ts";

const BOARD_FILE_KEY = "boardFile";
const POSTS_KEY = "posts";
const POSTS_KEPT = 10;
const STEPS_KEPT = 100;
const MESSAGE_LIMIT = 4_000;
const SELECTION_LIMIT = 500;
/** How long a list of the workspace's boards is used before the workspace is walked again; Refresh walks it at once. */
const BOARDS_KEPT_MS = 10_000;
const WATCH_SETTLES_MS = 150;

/** An operation that takes one step back or forward, and what it was. */
interface Step {
  operation: object;
  summary: string;
  touched: string[];
}

/** A board's undo and redo in a room, good while the board's file still holds `text`, the bytes its last step left. */
interface History {
  undo: Step[];
  redo: Step[];
  text: string;
}

/** What the room tab last read of a board: to tell an edit made outside it, and what that edit changed. */
interface Seen {
  text: string;
  board: BoardDocument;
}

interface BoardWatch {
  absolute: string;
  watcher: FSWatcher | null;
  timer: ReturnType<typeof setTimeout> | null;
  context: RoomTabContext;
}

const keyOf = (roomId: string, file: string) => `${roomId}\n${file}`;
const roomOf = (key: string) => key.slice(0, key.indexOf("\n"));
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const revisionOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const titleFromFile = (file: string) => capitalized(basename(file).replace(/\.board\.json$/, "").replace(/[-_]+/g, " ").trim()) || "Untitled board";

function postsIn(context: RoomTabContext): RoomPost[] {
  const stored = context.storage.get(POSTS_KEY);
  return Array.isArray(stored) ? (stored.filter((post) => typeof post === "object" && post !== null && typeof post.messageId === "string") as RoomPost[]) : [];
}

function readBoardText(absolute: string, file: string): { text: string; board: BoardDocument } {
  if (!existsSync(absolute)) throw new Error(`${file} isn't in the workspace any more: pick another board, or create one.`);
  const text = readFileSync(absolute, "utf8");
  try {
    return { text, board: parseBoard(text) };
  } catch (error) {
    throw new Error(`${file} doesn't read as a board: ${messageOf(error)}`);
  }
}

function outsideChange(before: BoardDocument, after: BoardDocument): RoomChange {
  const diff = diffBoards(before, after);
  const counts = diffCounts(diff);
  const parts = [
    ...(counts.added > 0 ? [`${counts.added} added`] : []),
    ...(counts.modified > 0 ? [`${counts.modified} changed`] : []),
    ...(counts.removed > 0 ? [`${counts.removed} removed`] : []),
    ...diff.meta,
  ];
  return {
    summary: parts.length === 0 ? "Saved outside this tab" : `Changed outside this tab: ${listed(parts)}`,
    touched: diff.changes.filter(({ status }) => status !== "removed").map(({ id }) => id),
    at: Date.now(),
    by: "outside",
  };
}

/** What Blueprint posts into the room: the user's words, then the board and what is selected on it, for the tagged agents. */
export function roomMessage(text: string, file: string, board: BoardDocument | null, selectedIds: readonly string[]) {
  const summary = board ? selectionSummary(board, selectedIds) : null;
  return [
    text,
    "",
    `Board: ${file}${board ? ` (“${board.title}”)` : ""}`,
    ...(summary === null ? [] : [summary]),
    "",
    `It's a Blueprint board in the room's workspace: open it with app_open({ app: "blueprint", file: ${JSON.stringify(file)} }), read it with app_state and change it with apply (plugin_guide({ plugin: "blueprint" }) shows the operations). The room's Blueprint tab shows your changes live.`,
  ].join("\n");
}

/**
 * The room tab's side in Mirador: each room's board in its workspace, edited by the room's owner and approvers with
 * undo and redo, watched for the edits agents make, and posts that tag the room's agents about it.
 */
export class RoomBoards {
  private histories = new Map<string, History>();
  private seen = new Map<string, Seen>();
  private lastChanges = new Map<string, RoomChange>();
  private boardLists = new Map<string, { at: number; listing: Listing }>();
  private watches = new Map<string, BoardWatch>();

  // --- State ---------------------------------------------------------------------------------------------------------------

  /** Never throws: Mirador would show the tab nothing but a problem, so what goes wrong is told in `problem`. */
  state(context: RoomTabContext): RoomBoardState {
    const base: RoomBoardState = {
      room: context.room.name,
      boards: [],
      boardsTruncated: false,
      boardFile: null,
      board: null,
      revision: null,
      problem: null,
      fileContents: {},
      canUndo: false,
      canRedo: false,
      undoSummary: null,
      redoSummary: null,
      lastChange: null,
      agents: this.agentsIn(context),
      posts: postsIn(context),
    };
    let listing: Listing;
    try {
      listing = this.boardsIn(context.room.workspace.folder);
    } catch (error) {
      return { ...base, problem: messageOf(error) };
    }
    const withBoards = { ...base, boards: listing.files, boardsTruncated: listing.truncated };
    const file = this.boardFileOf(context, listing.files);
    if (file === null) return withBoards;
    const key = keyOf(context.room.id, file);
    try {
      const { absolute } = resolveBoardFile(context.room.workspace.folder, file);
      this.watch(context, absolute);
      const { text, board } = readBoardText(absolute, file);
      this.notice(key, text, board);
      const history = this.historyOf(key, text);
      return {
        ...withBoards,
        boardFile: file,
        board,
        revision: revisionOf(text),
        fileContents: fileContentsFor(context.room.workspace.folder, board.nodes.filter((node): node is FileNode => node.kind === "file")),
        canUndo: history.undo.length > 0,
        canRedo: history.redo.length > 0,
        undoSummary: history.undo.at(-1)?.summary ?? null,
        redoSummary: history.redo.at(-1)?.summary ?? null,
        lastChange: this.lastChanges.get(key) ?? null,
      };
    } catch (error) {
      return { ...withBoards, boardFile: file, problem: messageOf(error) };
    }
  }

  private agentsIn(context: RoomTabContext): PluginRoomAgent[] {
    try {
      return context.agents();
    } catch {
      return [];
    }
  }

  private boardsIn(folder: string, fresh = false): Listing {
    const kept = this.boardLists.get(folder);
    if (!fresh && kept && Date.now() - kept.at < BOARDS_KEPT_MS) return kept.listing;
    const listing = findBoards(folder);
    this.boardLists.set(folder, { at: Date.now(), listing });
    return listing;
  }

  /** The room's board: the one it chose, or else the workspace's first, which it then keeps. */
  private boardFileOf(context: RoomTabContext, boards: string[]): string | null {
    const chosen = context.storage.get(BOARD_FILE_KEY);
    if (typeof chosen === "string" && chosen !== "") return chosen;
    const first = boards[0] ?? null;
    if (first !== null) context.storage.set(BOARD_FILE_KEY, first);
    return first;
  }

  /** Notes what the board's file holds now; bytes the room tab didn't write are an edit made outside it. */
  private notice(key: string, text: string, board: BoardDocument) {
    const before = this.seen.get(key);
    if (before !== undefined && before.text !== text) this.lastChanges.set(key, outsideChange(before.board, board));
    this.seen.set(key, { text, board });
  }

  /** The board's history, or a fresh one when its file changed since the history's last step: its steps no longer fit it. */
  private historyOf(key: string, text: string): History {
    const history = this.histories.get(key);
    if (history && history.text === text) return history;
    const fresh = { undo: [], redo: [], text };
    this.histories.set(key, fresh);
    return fresh;
  }

  // --- Actions -------------------------------------------------------------------------------------------------------------

  action(action: unknown, context: RoomTabContext): unknown {
    const asked = action as RoomBoardAction;
    if (typeof asked !== "object" || asked === null || typeof asked.type !== "string") throw new Error("The room tab sent an action Blueprint doesn't know.");
    const folder = context.room.workspace.folder;
    switch (asked.type) {
      case "select-board": {
        const { path, absolute } = resolveBoardFile(folder, asked.file);
        if (!existsSync(absolute)) throw new Error(`${path} isn't in the workspace.`);
        context.storage.set(BOARD_FILE_KEY, path);
        context.changed();
        return { file: path };
      }
      case "create-board": {
        if (typeof asked.file !== "string" || asked.file.trim() === "") throw new Error("Name the new board, e.g. architecture.");
        const { path, absolute } = prepareNewBoard(folder, boardFileNamed(asked.file));
        const title = typeof asked.title === "string" && asked.title.trim() !== "" ? asked.title.trim() : titleFromFile(path);
        writeFileSync(absolute, serializeBoard(emptyBoard(title)), { flag: "wx" });
        context.storage.set(BOARD_FILE_KEY, path);
        this.boardsIn(folder, true);
        context.changed();
        return { file: path };
      }
      case "apply":
        return this.step(context, asked.file, "edit", asked.operation);
      case "undo":
      case "redo":
        return this.step(context, asked.file, asked.type);
      case "refresh":
        this.boardsIn(folder, true);
        context.changed();
        return null;
      case "list-files":
        return listWorkspaceFiles(folder);
      case "post-to-room":
        return this.post(context, asked);
      default:
        throw new Error(`Blueprint's room tab has no action "${String((asked as { type: unknown }).type)}".`);
    }
  }

  /** The room's board, which an edit must be for: another editor may have switched the room to another board meanwhile. */
  private currentBoard(context: RoomTabContext, file: unknown) {
    const current = context.storage.get(BOARD_FILE_KEY);
    if (typeof current !== "string" || current !== file) throw new Error(`The room switched to ${typeof current === "string" ? current : "another board"}, so this change wasn't made.`);
    return resolveBoardFile(context.room.workspace.folder, current);
  }

  /**
   * Applies an edit, an undo or a redo to the board as its file holds it now, and writes it back: synchronously, so two
   * editors' edits never interleave. Undo and redo are refused once the file changed outside the room tab, since their
   * steps were made for the board as it was.
   */
  private step(context: RoomTabContext, file: unknown, kind: "edit" | "undo" | "redo", operation?: unknown) {
    const { path, absolute } = this.currentBoard(context, file);
    const key = keyOf(context.room.id, path);
    const { text, board } = readBoardText(absolute, path);
    this.notice(key, text, board);
    const known = this.histories.get(key);
    if (kind !== "edit" && known !== undefined && known.text !== text) {
      this.histories.delete(key);
      context.changed();
      throw new Error(`${path} changed outside this tab since its last edit here, so there is nothing to ${kind}: undo starts again from the board as it is now.`);
    }
    const history = this.historyOf(key, text);
    let applied: ReturnType<typeof applyOperation>;
    let summary: string;
    if (kind === "edit") {
      applied = applyOperation(board, operation);
      if (serializeBoard(applied.document) === text) return { summary: applied.summary, touched: [] };
      history.undo = [...history.undo, { operation: applied.inverse, summary: applied.summary, touched: applied.touched }].slice(-STEPS_KEPT);
      history.redo = [];
      summary = applied.summary;
    } else {
      const [from, to] = kind === "undo" ? [history.undo, history.redo] : [history.redo, history.undo];
      const step = from.at(-1);
      if (!step) throw new Error(`There is nothing to ${kind}.`);
      applied = applyOperation(board, step.operation);
      from.pop();
      to.push({ operation: applied.inverse, summary: step.summary, touched: applied.touched });
      summary = `${kind === "undo" ? "Undid" : "Redid"}: ${step.summary}`;
    }
    const next = serializeBoard(applied.document);
    if (next !== text) writeFileSync(absolute, next);
    history.text = next;
    this.seen.set(key, { text: next, board: applied.document });
    this.lastChanges.set(key, { summary, touched: applied.touched, at: Date.now(), by: "room" });
    context.changed();
    return { summary, touched: applied.touched };
  }

  private post(context: RoomTabContext, asked: Extract<RoomBoardAction, { type: "post-to-room" }>): RoomPost {
    const text = typeof asked.text === "string" ? asked.text.trim() : "";
    if (text === "") throw new Error("Write what to post to the room.");
    if (text.length > MESSAGE_LIMIT) throw new Error(`A post is at most ${MESSAGE_LIMIT} characters.`);
    if (!isStringArray(asked.agentIds)) throw new Error("Pick the room's agents to tag by their ids.");
    if (asked.selectedIds !== undefined && !isStringArray(asked.selectedIds)) throw new Error("The selection is a list of node and edge ids.");
    const agentIds = [...new Set(asked.agentIds)];
    const agents = new Map(context.agents().map((agent) => [agent.id, agent]));
    const gone = agentIds.filter((id) => !agents.has(id));
    if (gone.length > 0) throw new Error(`${listed(gone)} ${gone.length === 1 ? "isn't" : "aren't"} in this room any more: pick the agents to tag again.`);
    const { path, absolute } = this.currentBoard(context, asked.file);
    let board: BoardDocument | null = null;
    try {
      board = readBoardText(absolute, path).board;
    } catch {
      // Posting about a board that doesn't read still tells the agents which file it is.
    }
    const selectedIds = (asked.selectedIds ?? []).slice(0, SELECTION_LIMIT);
    const posted = context.postMessage({ text: roomMessage(text, path, board, selectedIds), tags: agentIds });
    const present = board ? new Set([...board.nodes, ...board.edges].map(({ id }) => id)) : new Set<string>();
    const post: RoomPost = {
      messageId: posted.id,
      text,
      file: path,
      agentIds,
      agentNames: agentIds.map((id) => agents.get(id)!.name),
      selected: selectedIds.filter((id) => present.has(id)).length,
      at: posted.at,
      answers: [],
    };
    context.storage.set(POSTS_KEY, [post, ...postsIn(context)].slice(0, POSTS_KEPT));
    context.changed();
    return post;
  }

  // --- Room agents' answers ------------------------------------------------------------------------------------------------

  /** An agent answered in the room: when it answers one of Blueprint's posts, the post shows it. */
  answered(event: PluginRoomAnswerEvent, context: RoomTabContext) {
    const posts = postsIn(context);
    const post = posts.find(({ messageId }) => messageId === event.messageId);
    if (!post) return;
    const name = this.agentsIn(context).find(({ id }) => id === event.agentId)?.name ?? post.agentNames[post.agentIds.indexOf(event.agentId)] ?? event.agentId;
    const answer = { answerId: event.answerId, agentId: event.agentId, agentName: name, ended: event.ended, at: event.at };
    const answered = { ...post, answers: [...post.answers.filter(({ answerId }) => answerId !== event.answerId), answer] };
    context.storage.set(POSTS_KEY, posts.map((each) => (each === post ? answered : each)));
    context.changed();
  }

  // --- Watching the board's file ---------------------------------------------------------------------------------------------

  /**
   * Watches the folder of the room's board (not the file, which an editor may replace) so that an agent's edit shows in
   * the tab as it lands. One watch per room, moved when the room switches boards.
   */
  private watch(context: RoomTabContext, absolute: string) {
    const roomId = context.room.id;
    const current = this.watches.get(roomId);
    if (current?.absolute === absolute) {
      current.context = context;
      return;
    }
    if (current) this.unwatch(roomId);
    const watched: BoardWatch = { absolute, watcher: null, timer: null, context };
    this.watches.set(roomId, watched);
    const name = basename(absolute);
    try {
      const watcher = watch(dirname(absolute), (_event, changed) => {
        if (changed !== null && changed.toString() !== name) return;
        if (watched.timer) clearTimeout(watched.timer);
        watched.timer = setTimeout(() => this.heard(roomId, watched), WATCH_SETTLES_MS);
      });
      watcher.on("error", () => this.unwatch(roomId));
      watcher.unref?.();
      watched.watcher = watcher;
    } catch {
      // Without a watch the board still updates on the room's own edits, answers and Refresh.
    }
  }

  private heard(roomId: string, watched: BoardWatch) {
    watched.timer = null;
    if (this.watches.get(roomId) !== watched) return;
    let text: string | null;
    try {
      text = existsSync(watched.absolute) ? readFileSync(watched.absolute, "utf8") : null;
    } catch {
      text = null;
    }
    const file = watched.context.storage.get(BOARD_FILE_KEY);
    const seen = typeof file === "string" ? this.seen.get(keyOf(roomId, file)) : undefined;
    if (text === null || seen?.text !== text) watched.context.changed();
  }

  private unwatch(roomId: string) {
    const watched = this.watches.get(roomId);
    if (!watched) return;
    if (watched.timer) clearTimeout(watched.timer);
    watched.watcher?.close();
    this.watches.delete(roomId);
  }

  /** Lets go of rooms where Blueprint isn't enabled any more. */
  sweep(roomIds: ReadonlySet<string>) {
    const known = new Set([...this.watches.keys(), ...[this.histories, this.seen, this.lastChanges].flatMap((map) => [...map.keys()].map(roomOf))]);
    for (const roomId of known) if (!roomIds.has(roomId)) this.forget(roomId);
  }

  /** Lets go of a room: its watch, its boards' histories and what was seen of them. */
  forget(roomId: string) {
    this.unwatch(roomId);
    for (const map of [this.histories, this.seen, this.lastChanges]) {
      for (const key of [...map.keys()]) if (roomOf(key) === roomId) map.delete(key);
    }
  }

  /** Stops every watch, for tests and for a host module that is unloaded. */
  dispose() {
    for (const roomId of [...this.watches.keys()]) this.unwatch(roomId);
  }

  /** The rooms watched now, for tests. */
  watchedRooms() {
    return [...this.watches.keys()];
  }
}
