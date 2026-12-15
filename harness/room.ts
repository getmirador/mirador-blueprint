import { readFileSync } from "node:fs";
import { join } from "node:path";
import host, { roomBoards } from "../canvas-host.ts";
import type { PluginRoomAgent, PluginRoomAnswerEnd, RoomPluginPost, RoomTabContext } from "../mirador/api.ts";
import type { RoomBoardState } from "../room/state.ts";

const ROOT = join(import.meta.dir, "..");
const ROOM_VIEW_JS = join(ROOT, "dist", "room-view.js");
const ROOM_HTML = join(import.meta.dir, "room.html");
/** As Mirador waits after `changed()` before it asks for the state again. */
const STATE_SETTLES_MS = 100;

export const HARNESS_AGENTS: PluginRoomAgent[] = [
  { id: "claude-host", name: "Claude", agent: "claude", brought: false, here: true },
  { id: "codex-ana", name: "Codex (Ana)", agent: "codex", brought: true, here: false },
];

export interface RoomSend {
  action: unknown;
  /** Sent from a read-only viewer's tab, which Mirador refuses. */
  readOnly: boolean;
  /** Why it was refused; absent when the host took it. */
  error?: string;
}

/** Mirador's side of Blueprint's room tab: one room, its storage and agents, and what the tab's views asked of it. */
export interface RoomSimulation {
  readonly roomId: string;
  agents: PluginRoomAgent[];
  /** What the plugin posted into the room, with the message ids it got. */
  posted: (RoomPluginPost & { id: string })[];
  /** Every `mirador.send` from a room tab, read-only ones too. */
  sends: RoomSend[];
  /** The messages the views jumped to with `mirador.openRoomMessage`. */
  opened: string[];
  storage: Map<string, unknown>;
  state(): Promise<RoomBoardState>;
  /** A room agent answers a message, as Mirador tells the plugin's `roomAnswer`; resolves to the answer's id. */
  answer(messageId: string, agentId: string, ended?: PluginRoomAnswerEnd): string;
  /** A fresh room on the same workspace: empty storage, no history, nothing recorded. */
  reset(): void;
}

export function startRoomSimulation(folder: string, broadcast: (message: unknown) => void) {
  let rooms = 0;
  let roomId = "";
  let messages = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const used: string[] = [];
  const storage = new Map<string, unknown>();
  const posted: RoomSimulation["posted"] = [];
  const sends: RoomSend[] = [];
  const opened: string[] = [];
  const json = (value: unknown) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

  const context = (): RoomTabContext => ({
    room: { id: roomId, name: "Design review", workspace: { id: "ws-harness", name: "shop", folder } },
    storage: { get: (key) => json(storage.get(key)), set: (key, value) => (value === undefined ? storage.delete(key) : storage.set(key, json(value))) },
    sharedStorage: { get: () => undefined, set: () => {} },
    changed,
    agents: () => simulation.agents,
    postMessage(post) {
      for (const tag of post.tags ?? []) if (!simulation.agents.some(({ id }) => id === tag)) throw new Error(`${tag} isn't in the room.`);
      const id = `message-${++messages}`;
      posted.push({ ...post, id });
      return { id, roomId, at: Date.now() };
    },
  });

  const state = async () => (await host.roomTab!.state(context())) as RoomBoardState;
  function changed() {
    if (timer || stopped) return;
    timer = setTimeout(async () => {
      timer = null;
      broadcast({ type: "room-state", state: await state() });
    }, STATE_SETTLES_MS);
  }

  const reset = () => {
    if (roomId !== "") roomBoards.forget(roomId);
    roomId = `room-${process.pid}-${Date.now()}-${++rooms}`;
    used.push(roomId);
    storage.clear();
    for (const list of [posted, sends, opened]) list.length = 0;
    simulation.agents = HARNESS_AGENTS.map((agent) => ({ ...agent }));
  };

  const simulation: RoomSimulation = {
    get roomId() {
      return roomId;
    },
    agents: [],
    posted,
    sends,
    opened,
    storage,
    state,
    answer(messageId, agentId, ended = "finished") {
      const answerId = `answer-${++messages}`;
      void host.roomAnswer!({ roomId, messageId, answerId, agentId, ended, at: Date.now() }, context());
      return answerId;
    },
    reset,
  };
  reset();

  const reply = (body: unknown) => Response.json(body);
  const page = (readOnly: boolean) => readFileSync(ROOM_HTML, "utf8").replace("__ROOM_CONFIG__", JSON.stringify({ readOnly }));

  /** Answers the room tab's requests; null for any other. */
  async function handle(request: Request, url: URL): Promise<Response | null> {
    switch (url.pathname) {
      case "/room":
        return new Response(page(url.searchParams.get("readOnly") === "1"), { headers: { "content-type": "text/html" } });
      case "/room-view.js":
        return new Response(Bun.file(ROOM_VIEW_JS), { headers: { "content-type": "text/javascript" } });
      case "/room/state":
        return reply(await state());
    }
    if (request.method !== "POST") return null;
    const body = (await request.json()) as Record<string, unknown>;
    switch (url.pathname) {
      case "/room/send": {
        const send: RoomSend = { action: body.action, readOnly: body.readOnly === true };
        sends.push(send);
        if (send.readOnly) {
          send.error = "Only the room's owner and approvers can change this.";
          return reply({ error: send.error });
        }
        try {
          return reply({ reply: (await host.roomTab!.action!(body.action, context())) ?? null });
        } catch (error) {
          send.error = error instanceof Error ? error.message : String(error);
          return reply({ error: send.error });
        }
      }
      case "/room/open-message":
        opened.push(String(body.messageId));
        return reply({ ok: true });
    }
    return null;
  }

  return {
    simulation,
    handle,
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      for (const id of used) roomBoards.forget(id);
    },
  };
}
