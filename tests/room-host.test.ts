import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseBoard, serializeBoard } from "../core/document.ts";
import { emptyBoard } from "../core/model.ts";
import { applyOperation } from "../core/ops.ts";
import { snippetOf } from "../core/text.ts";
import host from "../canvas-host.ts";
import type { PluginRoomAgent, RoomPluginPost, RoomTabContext } from "../mirador/api.ts";
import type { RoomBoardState, RoomPost, WorkspaceListing } from "../room/state.ts";
import { RoomBoards } from "../room/tab.ts";
import { checkedWorkspacePath } from "../room/workspace.ts";

const APP_TS = ["import x from 'x';", "", "export function handle() {", "  return 1;", "}", "", "export const A = 1;", "export const B = 2;", "export const C = 3;", "export const D = 4;"].join("\n") + "\n";

const ARCH = serializeBoard(
  parseBoard(
    JSON.stringify({
      schemaVersion: 1,
      title: "Checkout",
      nodes: [
        { id: "api", kind: "box", shape: "rounded", x: 0, y: 0, width: 160, height: 80, label: "API" },
        { id: "db", kind: "box", shape: "cylinder", x: 300, y: 0, width: 160, height: 80, label: "DB" },
        { id: "handler", kind: "file", x: 0, y: 200, width: 300, height: 150, label: "Handler", filePath: "src/app.ts", lineStart: 3, lineEnd: 5 },
        { id: "secret", kind: "file", x: 400, y: 200, width: 240, height: 96, label: "Env", filePath: ".env" },
        { id: "escape", kind: "file", x: 700, y: 200, width: 240, height: 96, label: "Out", filePath: "linked-out/away.board.json" },
        { id: "linked", kind: "file", x: 1000, y: 200, width: 240, height: 96, label: "Linked", filePath: "notes.txt" },
        { id: "gone", kind: "file", x: 1300, y: 200, width: 240, height: 96, label: "Gone", filePath: "src/missing.ts" },
      ],
      edges: [{ id: "api-db", from: "api", to: "db", label: "SQL" }],
    }),
  ),
);

const AGENTS: PluginRoomAgent[] = [
  { id: "claude-1", name: "Claude", agent: "claude", brought: false, here: true },
  { id: "codex-9", name: "Codex (Ana)", agent: "codex", brought: true, here: false },
];

interface FakeRoom {
  context: RoomTabContext;
  storage: Map<string, unknown>;
  posted: RoomPluginPost[];
  changes(): number;
}

function fakeRoom(folder: string, roomId = "room-1"): FakeRoom {
  const storage = new Map<string, unknown>();
  const posted: RoomPluginPost[] = [];
  let changes = 0;
  const json = (value: unknown) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
  const context: RoomTabContext = {
    room: { id: roomId, name: "Design review", workspace: { id: "ws-1", name: "shop", folder } },
    storage: { get: (key) => json(storage.get(key)), set: (key, value) => (value === undefined ? storage.delete(key) : storage.set(key, json(value))) },
    sharedStorage: { get: () => undefined, set: () => {} },
    changed: () => void changes++,
    agents: () => AGENTS,
    postMessage(post) {
      for (const tag of post.tags ?? []) if (!AGENTS.some(({ id }) => id === tag)) throw new Error(`No agent ${tag} in the room`);
      posted.push(post);
      return { id: `message-${posted.length}`, roomId, at: 1_000 + posted.length };
    },
  };
  return { context, storage, posted, changes: () => changes };
}

let workspace: string;
let outside: string;
let boards: RoomBoards;
let room: FakeRoom;

const write = (path: string, text: string) => {
  mkdirSync(dirname(join(workspace, path)), { recursive: true });
  writeFileSync(join(workspace, path), text);
};
const read = (path: string) => readFileSync(join(workspace, path), "utf8");
const state = (): RoomBoardState => boards.state(room.context);
const act = (action: unknown) => boards.action(action, room.context);

beforeEach(() => {
  const parent = mkdtempSync(join(tmpdir(), "blueprint-room-"));
  workspace = join(parent, "shop");
  outside = join(parent, "elsewhere");
  mkdirSync(outside);
  writeFileSync(join(parent, "outside.txt"), "secret outside the workspace\n");
  writeFileSync(join(outside, "away.board.json"), serializeBoard(emptyBoard("Away")));
  write("docs/arch.board.json", ARCH);
  write("team.board.json", serializeBoard(emptyBoard("Team")));
  write("src/app.ts", APP_TS);
  write("src/server.pem", "-----BEGIN PRIVATE KEY-----\n");
  write(".env", "API_KEY=hunter2\n");
  write(".env.local", "API_KEY=hunter3\n");
  write(".git/config", "[core]\n");
  write(".git/hidden.board.json", serializeBoard(emptyBoard("Git")));
  write("node_modules/pkg/deps.board.json", serializeBoard(emptyBoard("Deps")));
  write("dist/built.board.json", serializeBoard(emptyBoard("Built")));
  write(".cache/cached.board.json", serializeBoard(emptyBoard("Cached")));
  symlinkSync(join(workspace, ".env"), join(workspace, "notes.txt"));
  symlinkSync(outside, join(workspace, "linked-out"));
  boards = new RoomBoards();
  room = fakeRoom(workspace);
});

afterEach(() => {
  boards.dispose();
  rmSync(dirname(workspace), { recursive: true, force: true });
});

describe("the canvas host module", () => {
  test("has a room tab, hears room answers and runs in the background, with no canvas items or tools", () => {
    expect(host.items).toEqual({});
    expect(host.tools).toEqual({});
    expect(typeof host.roomTab?.state).toBe("function");
    expect(typeof host.roomTab?.action).toBe("function");
    expect(typeof host.roomAnswer).toBe("function");
    expect(typeof host.background).toBe("function");
  });
});

describe("workspace paths in a room", () => {
  test("are relative, stay in the workspace and leave secrets alone", () => {
    expect(checkedWorkspacePath("./docs//arch.board.json")).toEqual({ path: "docs/arch.board.json" });
    expect(checkedWorkspacePath("../outside.board.json")).toEqual({ problem: "../outside.board.json leads out of the room's workspace." });
    expect(checkedWorkspacePath("docs/../../x.board.json")).toMatchObject({ problem: expect.stringContaining("leads out") });
    expect(checkedWorkspacePath("/etc/passwd")).toMatchObject({ problem: expect.stringContaining("is absolute") });
    expect(checkedWorkspacePath(".git/x.board.json")).toMatchObject({ problem: expect.stringContaining("may hold secrets") });
    expect(checkedWorkspacePath("config/.env.production")).toMatchObject({ problem: expect.stringContaining("may hold secrets") });
    expect(checkedWorkspacePath("keys/id_rsa")).toMatchObject({ problem: expect.stringContaining("may hold secrets") });
    expect(checkedWorkspacePath("")).toEqual({ problem: "A file path is needed." });
  });
});

describe("the room's state", () => {
  test("lists the workspace's boards, skipping hidden folders, node_modules, dist and symlinks, and opens the first", () => {
    const shown = state();
    expect(shown.boards).toEqual(["docs/arch.board.json", "team.board.json"]);
    expect(shown.boardsTruncated).toBe(false);
    expect(shown.boardFile).toBe("docs/arch.board.json");
    expect(room.storage.get("boardFile")).toBe("docs/arch.board.json");
    expect(shown.board?.title).toBe("Checkout");
    expect(shown.problem).toBeNull();
    expect(shown.room).toBe("Design review");
    expect(shown.agents).toEqual(AGENTS);
    expect(shown.canUndo).toBe(false);
    expect(shown.revision).toMatch(/^[0-9a-f]{16}$/);
  });

  test("gives each file card the lines it shows, with every other line blank, and says why others can't be shown", () => {
    const { fileContents } = state();
    const app = fileContents["src/app.ts"];
    expect(app).toEqual({ state: "loaded", text: ["", "", "export function handle() {", "  return 1;", "}"].join("\n") + "\n" });
    expect(snippetOf((app as { text: string }).text, 3, 5)).toEqual(snippetOf(APP_TS, 3, 5));
    expect(JSON.stringify(fileContents)).not.toContain("import x");
    expect(fileContents[".env"]).toEqual({ state: "missing", message: ".env isn't shown in rooms: it may hold secrets." });
    expect(fileContents["linked-out/away.board.json"]).toEqual({ state: "missing", message: "linked-out/away.board.json leads out of the room's workspace." });
    expect(fileContents["notes.txt"]).toEqual({ state: "missing", message: "notes.txt isn't shown in rooms: it may hold secrets." });
    expect(fileContents["src/missing.ts"]).toEqual({ state: "missing", message: "Can't read src/missing.ts: it isn't in the workspace." });
    expect(JSON.stringify(fileContents)).not.toContain("hunter");
  });

  test("a card with no lines shows the file's first lines, and a file too big or not text says so", () => {
    write("docs/arch.board.json", serializeBoard(applyOperation(parseBoard(ARCH), { op: "update_node", id: "handler", lineStart: null, lineEnd: null }).document));
    expect(state().fileContents["src/app.ts"]).toEqual({ state: "loaded", text: APP_TS });
    write("src/app.ts", "x".repeat(3 * 1024 * 1024));
    expect(state().fileContents["src/app.ts"]).toEqual({ state: "missing", message: "src/app.ts is too big to preview." });
    write("src/app.ts", "\0\x01binary");
    expect(state().fileContents["src/app.ts"]).toEqual({ state: "missing", message: "src/app.ts isn't text." });
  });

  test("a board that doesn't parse, or went missing, is a problem, not a crash", () => {
    write("docs/arch.board.json", '{ "schemaVersion": 1, "nodes": [');
    const broken = state();
    expect(broken.board).toBeNull();
    expect(broken.boardFile).toBe("docs/arch.board.json");
    expect(broken.problem).toStartWith("docs/arch.board.json doesn't read as a board:");
    rmSync(join(workspace, "docs/arch.board.json"));
    expect(state().problem).toBe("docs/arch.board.json isn't in the workspace any more: pick another board, or create one.");
  });

  test("a workspace with no boards has none to show, and no problem", () => {
    const empty = mkdtempSync(join(tmpdir(), "blueprint-empty-"));
    const bare = fakeRoom(empty, "room-2");
    expect(boards.state(bare.context)).toMatchObject({ boards: [], boardFile: null, board: null, problem: null });
    rmSync(empty, { recursive: true, force: true });
  });

  test("a workspace folder that can't be reached is a problem", () => {
    const lost = fakeRoom(join(workspace, "no-such-folder"), "room-3");
    expect(boards.state(lost.context).problem).toContain("can't be reached");
  });
});

describe("choosing and creating boards", () => {
  test("select-board switches the room's board, and refuses boards outside the workspace or in .git", () => {
    expect(act({ type: "select-board", file: "team.board.json" })).toEqual({ file: "team.board.json" });
    expect(room.storage.get("boardFile")).toBe("team.board.json");
    expect(room.changes()).toBe(1);
    expect(state().board?.title).toBe("Team");
    expect(() => act({ type: "select-board", file: "../outside.board.json" })).toThrow("leads out of the room's workspace");
    expect(() => act({ type: "select-board", file: "linked-out/away.board.json" })).toThrow("leads out of the room's workspace");
    expect(() => act({ type: "select-board", file: ".git/hidden.board.json" })).toThrow("may hold secrets");
    expect(() => act({ type: "select-board", file: "src/app.ts" })).toThrow("isn't a board");
    expect(() => act({ type: "select-board", file: "docs/none.board.json" })).toThrow("isn't in the workspace");
    expect(room.storage.get("boardFile")).toBe("team.board.json");
  });

  test("create-board writes an empty board, names it from the file, and opens it", () => {
    expect(act({ type: "create-board", file: "architecture" })).toEqual({ file: "architecture.board.json" });
    expect(read("architecture.board.json")).toBe(serializeBoard(emptyBoard("Architecture")));
    expect(room.storage.get("boardFile")).toBe("architecture.board.json");
    expect(state().boards).toContain("architecture.board.json");
    expect(act({ type: "create-board", file: "docs/new/data-flow.board", title: "Data flow" })).toEqual({ file: "docs/new/data-flow.board.json" });
    expect(parseBoard(read("docs/new/data-flow.board.json")).title).toBe("Data flow");
  });

  test("create-board refuses a board that is there, paths that lead out, and secrets", () => {
    expect(() => act({ type: "create-board", file: "team" })).toThrow("team.board.json is already there");
    expect(() => act({ type: "create-board", file: "../outside" })).toThrow("leads out of the room's workspace");
    expect(() => act({ type: "create-board", file: "linked-out/new" })).toThrow("leads out of the room's workspace");
    expect(() => act({ type: "create-board", file: ".git/x" })).toThrow("may hold secrets");
    expect(() => act({ type: "create-board", file: "  " })).toThrow("Name the new board");
    expect(read("team.board.json")).toBe(serializeBoard(emptyBoard("Team")));
  });
});

describe("editing the board", () => {
  const move = { op: "move_nodes", positions: [{ id: "api", x: 40, y: 20 }] };

  test("apply writes the board canonically; undo brings back its exact bytes and redo the edit's", () => {
    state();
    const reply = act({ type: "apply", file: "docs/arch.board.json", operation: move });
    expect(reply).toMatchObject({ touched: ["api"] });
    const edited = read("docs/arch.board.json");
    expect(edited).toBe(serializeBoard(applyOperation(parseBoard(ARCH), move).document));
    expect(state()).toMatchObject({ canUndo: true, canRedo: false, lastChange: { by: "room", touched: ["api"] } });

    act({ type: "undo", file: "docs/arch.board.json" });
    expect(read("docs/arch.board.json")).toBe(ARCH);
    expect(state()).toMatchObject({ canUndo: false, canRedo: true });
    expect(state().lastChange?.summary).toStartWith("Undid: ");

    act({ type: "redo", file: "docs/arch.board.json" });
    expect(read("docs/arch.board.json")).toBe(edited);
    expect(state()).toMatchObject({ canUndo: true, canRedo: false });
    expect(state().lastChange?.summary).toStartWith("Redid: ");
    expect(room.changes()).toBe(3);
  });

  test("a new edit drops what could be redone, and a refused operation changes nothing", () => {
    state();
    act({ type: "apply", file: "docs/arch.board.json", operation: move });
    act({ type: "undo", file: "docs/arch.board.json" });
    act({ type: "apply", file: "docs/arch.board.json", operation: { op: "update_node", id: "db", label: "Orders DB" } });
    expect(state()).toMatchObject({ canUndo: true, canRedo: false });
    const before = read("docs/arch.board.json");
    expect(() => act({ type: "apply", file: "docs/arch.board.json", operation: { op: "nope" } })).toThrow('There is no operation "nope"');
    expect(read("docs/arch.board.json")).toBe(before);
    expect(() => act({ type: "redo", file: "docs/arch.board.json" })).toThrow("There is nothing to redo.");
  });

  test("an edit that changes nothing leaves the file and the undo history alone", () => {
    state();
    const changes = room.changes();
    act({ type: "apply", file: "docs/arch.board.json", operation: { op: "move_nodes", positions: [{ id: "api", x: 0, y: 0 }] } });
    expect(read("docs/arch.board.json")).toBe(ARCH);
    expect(room.changes()).toBe(changes);
    expect(state().canUndo).toBe(false);
  });

  test("an edit for a board the room switched away from isn't made", () => {
    state();
    act({ type: "select-board", file: "team.board.json" });
    expect(() => act({ type: "apply", file: "docs/arch.board.json", operation: move })).toThrow("The room switched to team.board.json, so this change wasn't made.");
    expect(read("docs/arch.board.json")).toBe(ARCH);
  });

  test("an edit made outside the tab clears undo instead of overwriting it, and shows what changed", () => {
    state();
    act({ type: "apply", file: "docs/arch.board.json", operation: move });
    const byAgent = applyOperation(parseBoard(read("docs/arch.board.json")), { op: "update_node", id: "db", label: "Orders" }).document;
    write("docs/arch.board.json", serializeBoard(byAgent));
    expect(() => act({ type: "undo", file: "docs/arch.board.json" })).toThrow("docs/arch.board.json changed outside this tab since its last edit here, so there is nothing to undo");
    expect(parseBoard(read("docs/arch.board.json")).nodes.find(({ id }) => id === "db")?.label).toBe("Orders");
    expect(state()).toMatchObject({ canUndo: false, canRedo: false, lastChange: { by: "outside", touched: ["db"], summary: "Changed outside this tab: 1 changed" } });

    act({ type: "apply", file: "docs/arch.board.json", operation: { op: "update_node", id: "api", label: "Gateway" } });
    write("docs/arch.board.json", serializeBoard(applyOperation(parseBoard(read("docs/arch.board.json")), { op: "add_node", id: "cache", label: "Cache", x: 0, y: 600 }).document));
    expect(state()).toMatchObject({ canUndo: false, lastChange: { by: "outside", touched: ["cache"] } });
    expect(() => act({ type: "undo", file: "docs/arch.board.json" })).toThrow("There is nothing to undo.");
  });

  test("refresh lists boards made since, and list-files gives editors the workspace's files without secrets", () => {
    state();
    write("later.board.json", serializeBoard(emptyBoard("Later")));
    expect(state().boards).not.toContain("later.board.json");
    act({ type: "refresh" });
    expect(state().boards).toContain("later.board.json");
    const listing = act({ type: "list-files" }) as WorkspaceListing;
    expect(listing.truncated).toBe(false);
    expect(listing.files).toContain("src/app.ts");
    expect(listing.files).toContain("docs/arch.board.json");
    for (const hidden of [".env", ".env.local", ".git/config", "src/server.pem", "node_modules/pkg/deps.board.json", "dist/built.board.json", "notes.txt", "linked-out/away.board.json"]) expect(listing.files).not.toContain(hidden);
  });

  test("an unknown action is refused", () => {
    expect(() => act({ type: "explode" })).toThrow('Blueprint\'s room tab has no action "explode".');
    expect(() => act("undo")).toThrow("doesn't know");
  });
});

describe("posting to the room", () => {
  test("tags the chosen agents with the board and what is selected, and keeps the post", () => {
    state();
    const before = room.changes();
    const post = act({ type: "post-to-room", text: "  Is the DB a single point of failure?  ", agentIds: ["claude-1", "codex-9"], selectedIds: ["db", "api-db", "ghost"], file: "docs/arch.board.json" }) as RoomPost;
    expect(room.posted).toHaveLength(1);
    const { text, tags } = room.posted[0]!;
    expect(tags).toEqual(["claude-1", "codex-9"]);
    expect(text).toStartWith("Is the DB a single point of failure?\n\nBoard: docs/arch.board.json (“Checkout”)\nSelected on the board: 1 node and 1 edge.\n- db cylinder “DB” @(300,0) 160×80\n- api-db: api → db “SQL” [orthogonal]\n\nIt's a Blueprint board");
    expect(text).toContain('app_open({ app: "blueprint", file: "docs/arch.board.json" })');
    expect(post).toEqual({ messageId: "message-1", text: "Is the DB a single point of failure?", file: "docs/arch.board.json", agentIds: ["claude-1", "codex-9"], agentNames: ["Claude", "Codex (Ana)"], selected: 2, at: 1_001, answers: [] });
    expect(room.storage.get("posts")).toEqual([post]);
    expect(state().posts).toEqual([post]);
    expect(room.changes()).toBe(before + 1);
  });

  test("without a selection says only which board; posts are kept newest first, the last ten", () => {
    state();
    for (let index = 1; index <= 12; index++) act({ type: "post-to-room", text: `Note ${index}`, agentIds: [], selectedIds: [], file: "docs/arch.board.json" });
    expect(room.posted[0]).toEqual({ text: expect.stringMatching(/^Note 1\n\nBoard: docs\/arch\.board\.json \(“Checkout”\)\n\nIt's a Blueprint board/), tags: [] });
    expect(state().posts.map(({ text }) => text)).toEqual(["Note 12", "Note 11", "Note 10", "Note 9", "Note 8", "Note 7", "Note 6", "Note 5", "Note 4", "Note 3"]);
  });

  test("refuses empty words, agents that aren't in the room, and a board the room switched away from", () => {
    state();
    const post = (fields: object) => act({ type: "post-to-room", text: "Look", agentIds: ["claude-1"], selectedIds: [], file: "docs/arch.board.json", ...fields });
    expect(() => post({ text: "   " })).toThrow("Write what to post to the room.");
    expect(() => post({ agentIds: ["claude-1", "gpt-x"] })).toThrow("gpt-x isn't in this room any more");
    expect(() => post({ agentIds: "claude-1" })).toThrow("Pick the room's agents");
    expect(() => post({ file: "team.board.json" })).toThrow("The room switched to docs/arch.board.json");
    expect(room.posted).toEqual([]);
  });

  test("an agent's answer to a post is kept with it; answers to other messages are ignored", () => {
    state();
    const post = act({ type: "post-to-room", text: "Look", agentIds: ["claude-1"], selectedIds: [], file: "docs/arch.board.json" }) as RoomPost;
    const before = room.changes();
    boards.answered({ roomId: "room-1", messageId: "someone-else", answerId: "a-0", agentId: "claude-1", ended: "finished", at: 5 }, room.context);
    expect(room.changes()).toBe(before);
    boards.answered({ roomId: "room-1", messageId: post.messageId, answerId: "a-1", agentId: "claude-1", ended: "finished", at: 7 }, room.context);
    expect(room.changes()).toBe(before + 1);
    expect(state().posts[0]!.answers).toEqual([{ answerId: "a-1", agentId: "claude-1", agentName: "Claude", ended: "finished", at: 7 }]);
    boards.answered({ roomId: "room-1", messageId: post.messageId, answerId: "a-1", agentId: "claude-1", ended: "failed", at: 9 }, room.context);
    expect(state().posts[0]!.answers).toEqual([{ answerId: "a-1", agentId: "claude-1", agentName: "Claude", ended: "failed", at: 9 }]);
  });
});

describe("watching the room's board", () => {
  const waitFor = async (condition: () => boolean, what: string) => {
    const deadline = Date.now() + 3_000;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting until ${what}`);
      await Bun.sleep(20);
    }
  };

  test("an edit on disk tells the room, the room's own edits don't twice, and the watch moves with the board", async () => {
    state();
    expect(boards.watchedRooms()).toEqual(["room-1"]);
    const start = room.changes();
    write("docs/arch.board.json", serializeBoard(applyOperation(parseBoard(ARCH), { op: "update_node", id: "db", label: "Orders" }).document));
    await waitFor(() => room.changes() > start, "the room hears of the edit");

    state();
    const settled = room.changes();
    act({ type: "apply", file: "docs/arch.board.json", operation: { op: "update_node", id: "api", label: "Gateway" } });
    await Bun.sleep(400);
    expect(room.changes()).toBe(settled + 1);

    act({ type: "select-board", file: "team.board.json" });
    state();
    const switched = room.changes();
    write("docs/arch.board.json", ARCH);
    await Bun.sleep(400);
    expect(room.changes()).toBe(switched);
    write("team.board.json", serializeBoard(emptyBoard("Team v2")));
    await waitFor(() => room.changes() > switched, "the room hears of the new board's edit");
  });

  test("sweep lets go of rooms Blueprint left, and dispose of every watch", () => {
    state();
    const other = fakeRoom(workspace, "room-2");
    boards.state(other.context);
    expect(boards.watchedRooms().sort()).toEqual(["room-1", "room-2"]);
    boards.sweep(new Set(["room-2"]));
    expect(boards.watchedRooms()).toEqual(["room-2"]);
    boards.dispose();
    expect(boards.watchedRooms()).toEqual([]);
  });
});
