import type { BoardDocument } from "../core/model.ts";
import type { PluginRoomAgent, PluginRoomAnswerEnd } from "../mirador/api.ts";
import type { FileContent } from "../view/board/types.ts";

/** An agent's answer to one of Blueprint's posts, as `roomAnswer` heard it. */
export interface RoomAnswer {
  answerId: string;
  agentId: string;
  /** The agent's name in the room when it answered, or its id when it had left. */
  agentName: string;
  ended: PluginRoomAnswerEnd;
  at: number;
}

/** A message the room tab posted into the room, and the answers it got so far. */
export interface RoomPost {
  messageId: string;
  /** What the user wrote, without the board's context Blueprint adds. */
  text: string;
  file: string;
  agentIds: string[];
  agentNames: string[];
  /** How many nodes and edges were selected when it was posted. */
  selected: number;
  at: number;
  answers: RoomAnswer[];
}

/** The last change made to the board, as far as the room tab knows: one of its own edits, or one made on disk. */
export interface RoomChange {
  summary: string;
  touched: string[];
  at: number;
  by: "room" | "outside";
}

/**
 * What every viewer of a room's Blueprint tab gets, owner and members alike: all a read-only viewer needs to draw the
 * board, since members can't send actions.
 */
export interface RoomBoardState {
  room: string;
  /** The workspace's boards, relative to its folder, sorted. */
  boards: string[];
  /** The workspace has more files than were looked at for boards. */
  boardsTruncated: boolean;
  /** The room's board, relative to the workspace's folder; null when the workspace has no board yet. */
  boardFile: string | null;
  /** Null when there is no board, or its file is gone or doesn't parse (see `problem`). */
  board: BoardDocument | null;
  /** Changes whenever the board's bytes do, so the view can keep the board it has while they don't. */
  revision: string | null;
  problem: string | null;
  /** The lines each file card shows, by the card's file path; other lines are left blank. */
  fileContents: Record<string, FileContent>;
  canUndo: boolean;
  canRedo: boolean;
  undoSummary: string | null;
  redoSummary: string | null;
  lastChange: RoomChange | null;
  agents: PluginRoomAgent[];
  /** Newest first. */
  posts: RoomPost[];
}

/** What the room tab's view sends to `roomTab.action`. */
export type RoomBoardAction =
  | { type: "select-board"; file: string }
  | { type: "create-board"; file: string; title?: string }
  | { type: "apply"; operation: object; file: string }
  | { type: "undo"; file: string }
  | { type: "redo"; file: string }
  | { type: "refresh" }
  | { type: "list-files" }
  | { type: "post-to-room"; text: string; agentIds: string[]; selectedIds: string[]; file: string };

/** `list-files`' reply: the workspace's files a card may show, for an editor picking one. */
export interface WorkspaceListing {
  files: string[];
  truncated: boolean;
}
