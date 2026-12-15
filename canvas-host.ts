import type { CanvasHost } from "./mirador/api.ts";
import { RoomBoards } from "./room/tab.ts";

/** How often background work lets go of rooms where Blueprint was turned off. */
const SWEEP_EVERY_MS = 60_000;

export const roomBoards = new RoomBoards();

/**
 * Blueprint's canvas plugin: its tab in Mirador's rooms, where the room draws on a board of its workspace together. It
 * has no tools of its own: agents edit boards with the app's app_open, app_state and apply, which the tab shows live.
 */
const host: CanvasHost = {
  items: {},
  tools: {},
  roomTab: {
    state: (context) => roomBoards.state(context),
    action: (action, context) => roomBoards.action(action, context),
  },
  roomAnswer: (event, context) => roomBoards.answered(event, context),
  background(context) {
    setInterval(() => roomBoards.sweep(new Set(context.rooms().map(({ id }) => id))), SWEEP_EVERY_MS).unref?.();
  },
};

export default host;
