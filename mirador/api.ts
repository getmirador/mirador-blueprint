/**
 * Copied from Mirador's shared/apps.ts, shared/canvas-plugins.ts and shared/canvas-document.ts, plugin API 36. Mirador
 * doesn't publish these types, so this holds the parts of them Blueprint uses: plugin.json, the app's and the canvas
 * plugin's host modules, and `window.mirador` in the app's view and in the room tab.
 */

export type PluginScope = "workspace" | "profile" | "both";
export type WorkspacePluginDefault = "every" | "chosen";

/** The parts of plugin.json Blueprint fills in: an app, and a canvas plugin for its room tab. */
export interface PluginManifest {
  name: string;
  title: string;
  /** The release as x.y.z, which the repo tags v<version>. */
  version: string;
  api: number;
  app: {
    /** The module, relative to the plugin's folder, whose default export is the AppHost. */
    host: string;
    /** One ES module, relative to the plugin's folder, that draws the app in a canvas frame with `window.mirador`. */
    view: string;
  };
  canvas?: {
    /** The module, relative to the plugin's folder, whose default export is the CanvasHost. */
    host: string;
    /** One ES module, relative to the plugin's folder, that draws the plugin's tabs and items in a canvas frame. */
    view: string;
  };
  /** API 28+: the plugin posts messages of its own in rooms where it is enabled; without it `postMessage` throws. */
  postsInRooms?: boolean;
  build?: string;
  /** API 32+: a markdown file the agent reads on demand with plugin_guide. */
  guide?: string;
  /** API 36+: where the plugin is switched on or off. */
  scope?: PluginScope;
  /** API 36+: whether a workspace-scoped plugin starts enabled in every workspace or only in chosen ones. */
  defaultWorkspaces?: WorkspacePluginDefault;
  icon?: string;
  description?: string;
  /** Up to 120 characters. */
  tagline?: string;
}

/** Who made a change: the agent, the user in the view, or someone editing the file outside the app. */
export type AppAuthor =
  | { kind: "agent"; conversationId: string; turnSeq: number | null }
  | { kind: "you" }
  | { kind: "outside" };

export interface AppChange {
  seq: number;
  author: AppAuthor;
  summary: string;
  /** Free-form; Blueprint names the ids of the nodes and edges a change made or changed. */
  touched: string[];
  at: number;
  /** API 29+: the user took it back with the app tab's undo. */
  undone?: true;
}

/** API 30+: a document the app opened in the workspace, and when. */
export interface AppRecentFile {
  file: string;
  openedAt: number;
}

/** The latest task run on a document, as the views show it. */
export interface AppTaskState {
  name: string;
  title: string;
  runId: number;
  state: "running" | "done" | "failed" | "stopped";
  author: AppAuthor;
  done: number | null;
  text: string | null;
  /** What the task said it did, once done. */
  summary: string | null;
  problem: string | null;
  startedAt: number;
  endedAt: number | null;
}

/** A document's file deleted or moved outside Mirador, or one it can't read anymore (PR #140). */
export type FileProblem = "gone" | "unreadable";

/** What a view gets on every change. */
export interface AppDocumentState<Document = unknown> {
  documentId: string;
  workspaceId: string;
  app: string;
  /** The document's file, relative to the workspace. */
  file?: string;
  /** Counts the times the workspace's files may have changed; `onFiles` fires when it moves. */
  filesChange?: number;
  /** Counts the times HEAD or its tags may have moved; `onGitChange` fires when it moves. */
  gitChange?: number;
  document: Document;
  lastChange: AppChange | null;
  /** Why the file's content isn't shown: it stopped parsing after an edit made outside Mirador, or the file can't be reached. */
  problem: string | null;
  /** Set when the problem is reaching the file, not what it holds (PR #140). */
  fileProblem?: FileProblem;
  /** The latest changes, the oldest first, with those the user took back, for the app tab's history (undo and redo). */
  history: AppChange[];
  /** The last documents the app opened in the workspace, newest first. */
  recentFiles?: AppRecentFile[];
  task: AppTaskState | null;
}

/**
 * What a plugin's host code exports. Mirador calls it in its own process: every call is guarded, and an error a call
 * throws is shown to whoever made the change, so its message should say what is wrong and what would work.
 */
export interface AppHost<Document = unknown> {
  /** Reads the document's file; throwing refuses the open. */
  parse(text: string): Document;
  serialize(document: Document): string;
  /** Applies one operation, made by the author. The inverse undoes it; touched names what it changed, for the view to show. */
  apply(document: Document, operation: unknown, author: AppAuthor): { document: Document; inverse: unknown; summary: string; touched?: string[] };
  /** The document in words, for the agent. */
  describe(document: Document): string;
  /** The document for a file the app edits rather than one of its own; null for the app's own document. */
  documentFor?(file: string): string | null;
  /** A new document, for opening the app on a file that doesn't exist yet. */
  create?(openedFile?: string): Document;
  /** Longer work than an operation, by name: the agent runs one with app_run, the view with `mirador.run`. */
  tasks?: Record<string, AppTask<Document>>;
}

export interface AppTask<Document = unknown> {
  /** What it does, in a few words, for the agent and the view. */
  title: string;
  /** Resolves to a summary of what it did, for whoever ran it. */
  run(context: AppTaskContext<Document>): Promise<string>;
}

export interface AppTaskContext<Document = unknown> {
  /** The document as it was when the task started. */
  document: Document;
  /** The absolute path of a file in the folder of the document, or below it; a path that leads out of the folder throws. */
  file(path: string): string;
  documentFolder: string;
  workspaceFolder: string;
  pluginFolder: string;
  /** Who ran the task, for the operations it applies. */
  author: AppAuthor;
  /** Applies an operation as `apply` does, in turn with the others, as made by whoever ran the task. */
  apply(operation: unknown): Promise<AppChange>;
  /** How far along it is, from 0 to 1, or null when it can't tell. */
  progress(done: number | null, text?: string): void;
  /** Aborted when the user stops the task, the app closes or Mirador stops. */
  signal: AbortSignal;
}

/** A repository's HEAD and tags, as an app's view reads them. */
export interface GitRefs {
  /** The commit HEAD names (its SHA); null in a repository with no commits yet. */
  head: string | null;
  /** Newest first. `date` is the tag's date, or its commit's for a lightweight tag, in ISO 8601. */
  tags: { name: string; commit: string; date: string }[];
}

/**
 * `window.mirador` in an app's view. Paths are named from the workspace, except `readFile`'s,
 * which are relative to the document's folder (`../` leads up to the workspace, not out of it).
 */
export interface MiradorBridge<Document = unknown> {
  /** Calls the listener with the state at once when there is one, then on every change; returns the way to stop. */
  onState(listener: (state: AppDocumentState<Document>) => void): () => void;
  /** Called when the workspace's files may have changed: after a task, an agent's turn, an open. */
  onFiles(listener: () => void): () => void;
  /** Called when HEAD or the tags may have moved, once the view asked for the refs. */
  onGitChange(listener: () => void): () => void;
  /** Fire and forget: the new state comes back through `onState`, and a refused operation shows only as a state that never arrives. */
  apply(operation: unknown): void;
  /** Sends the agent a message, as the user's, in the conversation the view is open in. */
  prompt(text: string, options?: { images?: Blob[] }): Promise<void>;
  /** A Storage the host keeps for the app in the workspace (1 MB of characters, shared by every document of the app). */
  storage: Storage;
  /** A file of the workspace as a Blob, named from the document's folder; capped at 10 MB. */
  readFile(path: string): Promise<Blob>;
  /** An address a video, audio or img element streams a file from. */
  mediaUrl(path: string): Promise<string>;
  /** The workspace's files, named from it. */
  listFiles(): Promise<{ files: string[]; truncated: boolean }>;
  /** Opens the app on another existing file of the workspace; refused while a task runs. */
  open(file: string): Promise<void>;
  /** The workspace's HEAD and tags; null outside a git repository. */
  gitRefs(): Promise<GitRefs | null>;
  /** A file of the workspace as it is at a ref (HEAD, a tag or a SHA); null when it isn't there at that ref. */
  readFileAt(ref: string, path: string): Promise<Blob | null>;
  /** The workspace's files that differ from a ref. */
  changedSince(ref: string): Promise<string[]>;
  /** Starts one of the app's tasks. */
  run(task: string): void;
  stopTask(): void;
  /** Tells the agent what is selected, in the app's own words (null for nothing); `app_state` and `prompt` quote it. */
  select(selection: string | null): void;
}

// --- The canvas plugin: Blueprint's room tab --------------------------------------------------------------------------

/** What the plugin keeps; values are JSON. */
export interface CanvasPluginStorage {
  get(key: string): unknown;
  /** Undefined takes the key out. */
  set(key: string, value: unknown): void;
}

export interface PluginWorkspace {
  id: string;
  name: string;
  /** The workspace's folder, absolute, on the computer Mirador runs on. */
  folder: string;
}

/** API 28+: a room where the plugin is enabled. */
export interface PluginRoom {
  id: string;
  name: string;
  /** The workspace the room's agents work in. */
  workspace: PluginWorkspace;
}

/** API 28+: an agent in a room, one of the host's profiles or one a member brought. */
export interface PluginRoomAgent {
  /** Its id in the room: the profile's id for a host agent, or the brought agent's id. */
  id: string;
  /** How the room calls it: the profile's name, or "Name (Bringer)" for a brought agent. */
  name: string;
  /** The agent it runs, e.g. "claude" or "codex". */
  agent: string;
  brought: boolean;
  /** Whether it can take tasks now: always for host agents; for brought ones, whether the bringer is connected. */
  here: boolean;
}

/** API 28+: a message the plugin posts into a room, tagging any of its agents. */
export interface RoomPluginPost {
  text: string;
  /** Ids of room agents to tag, from `agents()`. */
  tags?: string[];
}

export interface PostedRoomMessage {
  id: string;
  roomId: string;
  at: number;
}

export type PluginRoomAnswerEnd = "finished" | "stopped" | "failed" | "declined" | "away" | "refused" | "taken-out";

/** API 28+: a room agent's answer, as it posts. */
export interface PluginRoomAnswerEvent {
  roomId: string;
  /** The room message it answers, e.g. one `postMessage` returned. */
  messageId: string;
  /** The answer's own message id in the room. */
  answerId: string;
  agentId: string;
  ended: PluginRoomAnswerEnd;
  at: number;
}

/** API 28+: what a room tab and room background work reach. */
export interface RoomTabContext {
  room: PluginRoom;
  /** What the plugin keeps for this room alone, across restarts. */
  storage: CanvasPluginStorage;
  /** What the plugin keeps across workspaces and rooms. */
  sharedStorage: CanvasPluginStorage;
  /** Mirador asks `state` again soon after (100 ms) and hands it to the tab wherever the room is open. */
  changed(): void;
  agents(): PluginRoomAgent[];
  /** Throws unless plugin.json sets `postsInRooms`, the plugin is enabled in the room, and every tagged agent is in it. */
  postMessage(post: RoomPluginPost): PostedRoomMessage;
}

/**
 * API 28+: the plugin's tab in each room where it is enabled. Its view gets `state` through `mirador.onState`;
 * `mirador.send` reaches `action`, which Mirador lets only the room's owner and approvers call.
 */
export interface RoomTab<State = unknown> {
  shows?(context: RoomTabContext): boolean | Promise<boolean>;
  state(context: RoomTabContext): State | Promise<State>;
  action?(action: unknown, context: RoomTabContext): unknown;
}

/** API 11+ (rooms 28+): what the plugin's background work reaches. */
export interface PluginBackgroundContext {
  rooms(): PluginRoom[];
  inRoom(roomId: string): RoomTabContext;
  storage: CanvasPluginStorage;
}

/** What a canvas plugin's host module exports: Blueprint has no canvas items or tools, only its room tab. */
export interface CanvasHost {
  items: Record<string, never>;
  tools: Record<string, never>;
  roomTab?: RoomTab;
  /** A room agent's answer in a room where the plugin is enabled; never holds up the room. */
  roomAnswer?(event: PluginRoomAnswerEvent, context: RoomTabContext): void | Promise<void>;
  /** Once, as Mirador starts. */
  background?(context: PluginBackgroundContext): void | Promise<void>;
}

/** Where a plugin's canvas view draws. */
export type PluginViewPlace = "canvas" | "window" | "tab" | "room-tab";

/** `window.mirador` in a plugin's canvas view, as the room tab has it. */
export interface PluginViewBridge<State = unknown> {
  place: PluginViewPlace;
  /** In a room tab: true for members and collaborators, who can't send actions; false for the owner and approvers. */
  readOnly?: boolean;
  /** The tab's `roomTab.state`, at once when known and again on every change. */
  onState(listener: (state: State) => void): () => void;
  /** Reaches `roomTab.action`; resolves to its reply, or rejects with why there is none. */
  send(action: unknown): Promise<unknown>;
  /** Rejects in a room tab: a room has no single agent to send to. */
  prompt(text: string): Promise<void>;
  openLink(url: string): void;
  setFullscreen(on: boolean): void;
  /** API 28+, in a room tab: scrolls the room's timeline to the message and highlights it. */
  openRoomMessage?(messageId: string): Promise<void>;
}
