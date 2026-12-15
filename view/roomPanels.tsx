import { useCallback, useEffect, useRef, useState } from "react";
import { folderOf, nameOf } from "../core/paths.ts";
import { plural, quoted } from "../core/words.ts";
import type { PluginRoomAgent, PluginRoomAnswerEnd } from "../mirador/api.ts";
import type { RoomPost } from "../room/state.ts";
import { useDismiss } from "./controls.tsx";

/** A popover's open state, closed by a click outside it or Escape. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(anchor, open, close);
  return { open, setOpen, close, anchor };
}

const failureOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// --- Boards -------------------------------------------------------------------------------------------------------------

export interface RoomBoardsMenuProps {
  boards: string[];
  current: string | null;
  truncated: boolean;
  /** Members see the room's boards but can't switch them. */
  readOnly: boolean;
  onOpen(file: string): void;
}

/** The workspace's boards; the owner and approvers switch the whole room to one. */
export function RoomBoardsMenu({ boards, current, truncated, readOnly, onOpen }: RoomBoardsMenuProps) {
  const { open, setOpen, anchor } = usePopover();
  return (
    <div className="bp-popover-anchor" ref={anchor}>
      <button type="button" className="bp-button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        Boards ▾
      </button>
      {open && (
        <div className="bp-popover" role="menu" aria-label="Boards">
          <h3>In the room's workspace</h3>
          {readOnly && <p className="bp-note">Only the room's owner and approvers switch the room's board.</p>}
          {boards.length === 0 && <p className="bp-note">No .board.json files yet.</p>}
          {boards.map((file) => (
            <button
              key={file}
              type="button"
              role="menuitem"
              className={`bp-menu-item${file === current ? " active" : ""}`}
              data-board={file}
              disabled={file === current || readOnly}
              title={file}
              onClick={() => {
                setOpen(false);
                onOpen(file);
              }}
            >
              <span>{nameOf(file)}</span>
              <span className="path">{folderOf(file) || "workspace root"}</span>
              {file === current && <span className="mark">open</span>}
            </button>
          ))}
          {truncated && <p className="bp-note">The workspace has more files than were looked through; Refresh after adding a board.</p>}
        </div>
      )}
    </div>
  );
}

/** Names a new board and creates it; the room switches to it. */
export function NewBoardForm({ onCreate, autoFocus = false }: { onCreate(file: string): Promise<unknown>; autoFocus?: boolean }) {
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const create = () => {
    if (name.trim() === "" || busy) return;
    setBusy(true);
    setProblem(null);
    onCreate(name.trim()).then(
      () => setName(""),
      (error) => setProblem(failureOf(error)),
    ).finally(() => setBusy(false));
  };
  return (
    <form
      className="bp-room-new"
      aria-label="New board"
      onSubmit={(event) => {
        event.preventDefault();
        create();
      }}
    >
      <input autoFocus={autoFocus} aria-label="New board's file" placeholder="e.g. architecture" value={name} onChange={(event) => setName(event.target.value)} />
      <button type="submit" className="bp-button primary" disabled={name.trim() === "" || busy}>
        Create
      </button>
      {problem && (
        <p className="bp-note" role="alert">
          {problem}
        </p>
      )}
    </form>
  );
}

export function NewBoardButton({ onCreate }: { onCreate(file: string): Promise<unknown> }) {
  const { open, setOpen, close, anchor } = usePopover();
  return (
    <div className="bp-popover-anchor" ref={anchor}>
      <button type="button" className="bp-button" aria-expanded={open} title="Create a .board.json in the room's workspace" onClick={() => setOpen(!open)}>
        + New board
      </button>
      {open && (
        <div className="bp-popover" role="dialog" aria-label="Create a board">
          <h3>New board</h3>
          <NewBoardForm autoFocus onCreate={(file) => onCreate(file).then(close)} />
        </div>
      )}
    </div>
  );
}

// --- Posting to the room ---------------------------------------------------------------------------------------------------

export interface PostToRoomProps {
  agents: PluginRoomAgent[];
  /** How many nodes and edges are selected: the post is about them. */
  selected: number;
  onPost(text: string, agentIds: string[]): Promise<unknown>;
}

/** "Post to room": the user's words about the board and what is selected, tagging the room's agents they pick. */
export function PostToRoom({ agents, selected, onPost }: PostToRoomProps) {
  const { open, setOpen, close, anchor } = usePopover();
  const [text, setText] = useState("");
  const [tagged, setTagged] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const message = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open) message.current?.focus();
  }, [open]);
  const present = tagged.filter((id) => agents.some((agent) => agent.id === id));
  const post = () => {
    if (text.trim() === "" || busy) return;
    setBusy(true);
    setProblem(null);
    onPost(text.trim(), present)
      .then(
        () => {
          setText("");
          close();
        },
        (error) => setProblem(failureOf(error)),
      )
      .finally(() => setBusy(false));
  };
  const toggle = (id: string) => setTagged(present.includes(id) ? present.filter((each) => each !== id) : [...present, id]);
  return (
    <div className="bp-popover-anchor" ref={anchor}>
      <button type="button" className="bp-button primary" aria-expanded={open} title="Post about the board to the room, tagging its agents" onClick={() => setOpen(!open)}>
        Post to room
      </button>
      {open && (
        <div className="bp-popover right bp-room-post" role="dialog" aria-label="Post to the room">
          <h3>Tag agents</h3>
          {agents.length === 0 ? (
            <p className="bp-note">No agents are in this room; the post goes to its people.</p>
          ) : (
            <div className="bp-chips" role="group" aria-label="Agents to tag">
              {agents.map((agent) => (
                <button
                  key={agent.id}
                  type="button"
                  className="bp-chip"
                  aria-pressed={present.includes(agent.id)}
                  data-agent-id={agent.id}
                  title={agent.here ? `${agent.name} (${agent.agent})` : `${agent.name} isn't connected now: it answers once its person is back`}
                  onClick={() => toggle(agent.id)}
                >
                  @{agent.name}
                  {!agent.here && <span className="away"> (away)</span>}
                </button>
              ))}
            </div>
          )}
          {selected > 0 && <span className="bp-pill">About {plural(selected, "selected item")}</span>}
          <textarea
            ref={message}
            aria-label="Message to the room"
            placeholder={selected > 0 ? "What should the agents do with the selection?" : "What should the agents look at on this board?"}
            rows={3}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                post();
              }
            }}
          />
          {problem && (
            <p className="bp-note" role="alert">
              {problem}
            </p>
          )}
          <div className="actions">
            <span className="bp-note">{present.length === 0 ? "No agent tagged" : `Tags ${plural(present.length, "agent")}`}</span>
            <button type="button" className="bp-button primary" disabled={text.trim() === "" || busy} onClick={post}>
              Post
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// --- What was posted ------------------------------------------------------------------------------------------------------

const ENDED: Record<PluginRoomAnswerEnd, string> = {
  finished: "answered",
  stopped: "stopped",
  failed: "failed",
  declined: "declined",
  away: "away",
  refused: "refused",
  "taken-out": "taken out",
};

/** How the newest post fares: who answered of those it tagged. */
function standingOf(post: RoomPost) {
  if (post.agentIds.length === 0) return "posted";
  const answered = new Set(post.answers.map(({ agentId }) => agentId)).size;
  return answered >= post.agentIds.length ? `${answered} of ${post.agentIds.length} answered` : `waiting for ${post.agentIds.length - answered} of ${post.agentIds.length}`;
}

/** The room tab's recent posts and the agents' answers, each a link to the message in the room's timeline. */
export function RoomPosts({ posts, onOpen }: { posts: RoomPost[]; onOpen?: (messageId: string) => void }) {
  const { open, setOpen, close, anchor } = usePopover();
  const newest = posts[0];
  if (!newest) return null;
  const jump = (messageId: string) => {
    close();
    onOpen?.(messageId);
  };
  return (
    <div className="bp-popover-anchor" ref={anchor}>
      <button type="button" className="bp-button" aria-haspopup="dialog" aria-expanded={open} data-standing={standingOf(newest)} title="What was posted from this tab, and the agents' answers" onClick={() => setOpen(!open)}>
        Posts <span className="bp-pill">{standingOf(newest)}</span> ▾
      </button>
      {open && (
        <div className="bp-popover right bp-room-posts" role="dialog" aria-label="Posts to the room">
          {posts.map((post) => (
            <section key={post.messageId} className="bp-room-posted" data-message-id={post.messageId}>
              <p className="said">{quoted(post.text, 120)}</p>
              <p className="bp-note">
                {post.agentNames.length > 0 ? `To ${post.agentNames.map((name) => `@${name}`).join(", ")}` : "To the room"} · {post.file}
                {post.selected > 0 ? ` · ${plural(post.selected, "selected item")}` : ""}
              </p>
              <div className="row wrap">
                {onOpen && (
                  <button type="button" className="bp-button" onClick={() => jump(post.messageId)}>
                    Show post
                  </button>
                )}
                {post.answers.map((answer) => (
                  <button
                    key={answer.answerId}
                    type="button"
                    className={`bp-button answer ended-${answer.ended}`}
                    data-answer-id={answer.answerId}
                    disabled={!onOpen}
                    title={onOpen ? `Show ${answer.agentName}'s answer in the room` : undefined}
                    onClick={() => jump(answer.answerId)}
                  >
                    {answer.agentName}: {ENDED[answer.ended]}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
