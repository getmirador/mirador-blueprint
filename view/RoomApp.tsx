import { useCallback, useEffect, useMemo, useState } from "react";
import { diffDecorations } from "../core/diff.ts";
import { takenIds } from "../core/ids.ts";
import { addNodeOperation } from "../core/interaction.ts";
import { DEFAULT_SIZES, type BoardDocument, type BoxShape, type Viewport } from "../core/model.ts";
import { nameOf } from "../core/paths.ts";
import type { PluginViewBridge } from "../mirador/api.ts";
import type { RoomBoardAction, RoomBoardState, WorkspaceListing } from "../room/state.ts";
import { BoardCanvas } from "./board/BoardCanvas.tsx";
import type { FileContent, FilePlacement, Tool } from "./board/types.ts";
import { CommitInput } from "./controls.tsx";
import type { WorkspaceFiles } from "./fileContents.ts";
import { Inspector } from "./Inspector.tsx";
import { FilePicker, Toolbar, TOOL_KEYS } from "./panels.tsx";
import { NewBoardButton, NewBoardForm, PostToRoom, RoomBoardsMenu, RoomPosts } from "./roomPanels.tsx";

export type RoomBridge = PluginViewBridge<RoomBoardState | null>;

const NOTICE_MS = 6000;
const VIEWS_KEY = "blueprint:room-views";
const LOADING: FileContent = { state: "loading" };
const VIEWING_TOOLS: ReadonlySet<Tool> = new Set(["select", "hand"]);

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement);

const failureOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Where each board was last looked at, for this frame's life and, where the frame may keep it, the browser tab's: a
 * sandboxed room tab has no Mirador storage, and its sessionStorage can throw.
 */
const views = (() => {
  const known = new Map<string, Viewport>();
  try {
    for (const [file, view] of Object.entries(JSON.parse(sessionStorage.getItem(VIEWS_KEY) ?? "{}") as Record<string, Viewport>)) known.set(file, view);
  } catch {
    // Kept for this frame only.
  }
  return {
    of: (file: string) => known.get(file) ?? null,
    remember(file: string, view: Viewport) {
      known.set(file, view);
      try {
        sessionStorage.setItem(VIEWS_KEY, JSON.stringify(Object.fromEntries(known)));
      } catch {
        // Kept for this frame only.
      }
    },
  };
})();

/** Blueprint's tab in a Mirador room: the room's board, which the owner and approvers edit and members watch. */
export function RoomApp({ mirador }: { mirador: RoomBridge }) {
  const [state, setState] = useState<RoomBoardState | null>(null);
  const [received, setReceived] = useState(false);
  useEffect(
    () =>
      mirador.onState((next) => {
        setReceived(true);
        setState(next);
      }),
    [mirador],
  );
  const readOnly = mirador.readOnly === true;
  if (!received) return <div className="bp-empty">Opening the room's board…</div>;
  if (!state) return <div className="bp-empty">Blueprint couldn't read the room's board.</div>;
  return <RoomBoard key={state.boardFile ?? ""} mirador={mirador} state={state} readOnly={readOnly} />;
}

/** The board as the state has it, the same object while its bytes don't change, so edits in flight keep their preview. */
function useSteadyBoard(state: RoomBoardState): BoardDocument | null {
  return useMemo(() => state.board, [state.revision, state.boardFile]);
}

/** The workspace's files for the file picker, asked of the host while the picker is open: only editors list them. */
function useWorkspaceListing(send: (action: RoomBoardAction) => Promise<unknown>, wanted: boolean): WorkspaceFiles {
  const [listing, setListing] = useState<WorkspaceFiles>({ files: [], truncated: false, error: null, loaded: false });
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    send({ type: "list-files" }).then(
      (reply) => {
        const { files, truncated } = reply as WorkspaceListing;
        if (current) setListing({ files, truncated, error: null, loaded: true });
      },
      (error) => current && setListing((previous) => ({ ...previous, error: failureOf(error), loaded: true })),
    );
    return () => {
      current = false;
    };
  }, [wanted, send]);
  return listing;
}

function RoomBoard({ mirador, state, readOnly }: { mirador: RoomBridge; state: RoomBoardState; readOnly: boolean }) {
  const board = useSteadyBoard(state);
  const file = state.boardFile;
  const [selected, setSelected] = useState<string[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [boxShape, setBoxShape] = useState<BoxShape>("rect");
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [picking, setPicking] = useState<{ title: string; onPick(path: string): void } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [touched, setTouched] = useState<{ at: number; ids: string[] } | null>(null);

  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  /** Members never reach the host: Mirador refuses their actions, and the tab doesn't try. */
  const send = useCallback((action: RoomBoardAction) => (readOnly ? Promise.reject(new Error("This room tab is read-only.")) : mirador.send(action)), [mirador, readOnly]);
  const act = useCallback((action: RoomBoardAction) => void send(action).catch((error) => setNotice(failureOf(error))), [send]);
  const apply = useCallback((operation: object) => file !== null && act({ type: "apply", operation, file }), [act, file]);
  const workspace = useWorkspaceListing(send, picking !== null);

  const selection = useMemo(() => {
    const present = new Set(board ? [...board.nodes, ...board.edges].map(({ id }) => id) : []);
    return new Set(selected.filter((id) => present.has(id)));
  }, [selected, board]);

  // --- What changed outside the tab, such as an agent's edit ------------------------------------------------------------

  const lastChange = state.lastChange;
  useEffect(() => {
    if (!lastChange || lastChange.by !== "outside") return;
    setNotice(lastChange.summary);
    if (lastChange.touched.length > 0) setTouched({ at: lastChange.at, ids: lastChange.touched });
  }, [lastChange?.at]);
  const clearTouched = useCallback(() => setTouched(null), []);
  const decorations = useMemo(() => diffDecorations(null, touched), [touched]);

  const fileContents = state.fileContents;
  const contentsKey = JSON.stringify(fileContents);
  const fileContentOf = useMemo(() => (filePath: string) => fileContents[filePath] ?? LOADING, [contentsKey]);

  // --- Keys: tools, undo and redo ----------------------------------------------------------------------------------------

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return;
      const command = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (command && !event.altKey && (key === "z" || key === "y")) {
        if (readOnly || file === null) return;
        event.preventDefault();
        const redo = key === "y" || event.shiftKey;
        if (redo ? state.canRedo : state.canUndo) act({ type: redo ? "redo" : "undo", file });
        return;
      }
      if (command || event.altKey || event.repeat) return;
      const chosen = TOOL_KEYS[key];
      if (chosen && (!readOnly || VIEWING_TOOLS.has(chosen))) setTool(chosen);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [readOnly, file, state.canUndo, state.canRedo, act]);

  // --- Files on cards -------------------------------------------------------------------------------------------------------

  const requestFile = useCallback(
    (placement: FilePlacement) => {
      if (!board) return;
      setPicking({
        title: "Pick a file for the card",
        onPick(filePath) {
          const operation = addNodeOperation(board, { kind: "file", filePath, label: nameOf(filePath), area: placement.area }, placement.at, DEFAULT_SIZES.file, takenIds(board));
          apply(placement.parentId === undefined ? operation : { ...operation, parentId: placement.parentId });
          setSelected([operation.id]);
        },
      });
    },
    [board, apply],
  );

  const create = (typed: string) => send({ type: "create-board", file: typed });
  const post = (text: string, agentIds: string[]) => (file === null ? Promise.reject(new Error("The room has no board to post about.")) : send({ type: "post-to-room", text, agentIds, selectedIds: [...selection], file }));
  const openRoomMessage = mirador.openRoomMessage ? (messageId: string) => void mirador.openRoomMessage!(messageId).catch((error) => setNotice(failureOf(error))) : undefined;
  const singleContainer = board && selection.size === 1 ? board.nodes.find((node) => selection.has(node.id) && node.kind === "container") : undefined;

  return (
    <div className="bp-app bp-room" data-read-only={readOnly ? "true" : "false"}>
      <header className="bp-topbar">
        <span className="bp-room-name" title="The room">
          {state.room}
        </span>
        {board && (
          <CommitInput
            className="bp-title"
            aria-label="Board title"
            value={board.title}
            disabled={readOnly}
            size={Math.max(8, Math.min(40, board.title.length + 2))}
            onCommit={(title) => apply({ op: "set_meta", title })}
          />
        )}
        <span className="bp-file" title={file ?? undefined}>
          {file ?? ""}
        </span>
        <RoomBoardsMenu boards={state.boards} current={file} truncated={state.boardsTruncated} readOnly={readOnly} onOpen={(chosen) => act({ type: "select-board", file: chosen })} />
        {!readOnly && <NewBoardButton onCreate={create} />}
        {!readOnly && (
          <button type="button" className="bp-button" title="Read the board and the workspace's boards again" onClick={() => act({ type: "refresh" })}>
            Refresh
          </button>
        )}
        {readOnly && (
          <span className="bp-badge" role="status" title="Only the room's owner and approvers change the board">
            Read-only
          </span>
        )}
        <span className="bp-spacer" />
        {notice && (
          <span className="bp-file" role="status">
            {notice}
          </span>
        )}
        <RoomPosts posts={state.posts} onOpen={openRoomMessage} />
        {!readOnly && file !== null && (
          <>
            <button type="button" className="bp-button" aria-label="Undo" disabled={!state.canUndo} title={state.undoSummary ? `Undo: ${state.undoSummary} (⌘Z)` : "Nothing to undo"} onClick={() => act({ type: "undo", file })}>
              ↶
            </button>
            <button type="button" className="bp-button" aria-label="Redo" disabled={!state.canRedo} title={state.redoSummary ? `Redo: ${state.redoSummary} (⇧⌘Z)` : "Nothing to redo"} onClick={() => act({ type: "redo", file })}>
              ↷
            </button>
            <PostToRoom agents={state.agents} selected={selection.size} onPost={post} />
          </>
        )}
      </header>
      {board && (
        <Toolbar
          tool={tool}
          onTool={setTool}
          boxShape={boxShape}
          onBoxShape={(shape) => {
            setBoxShape(shape);
            setTool("box");
          }}
          readOnly={readOnly}
          snapToGrid={board.snapToGrid ?? false}
          onSnap={(snapToGrid) => apply({ op: "set_meta", snapToGrid })}
          layoutTarget={singleContainer ? { id: singleContainer.id, label: singleContainer.label } : null}
          onLayout={(direction, parentId) => apply({ op: "auto_layout", direction, ...(parentId ? { parentId } : {}) })}
          taskRunning={false}
          inspectorOpen={inspectorOpen}
          onInspector={setInspectorOpen}
        />
      )}
      {state.problem !== null && (
        <div className="bp-banner problem" role="alert">
          <span className="grow">{state.problem}</span>
        </div>
      )}
      <div className="bp-main">
        {board ? (
          <BoardCanvas
            board={board}
            readOnly={readOnly}
            selection={selection}
            onSelectionChange={setSelected}
            onCommit={readOnly ? undefined : apply}
            initialViewport={file === null ? null : views.of(file)}
            onViewportChange={(view) => file !== null && views.remember(file, view)}
            decorations={decorations}
            fileContentOf={fileContentOf}
            tool={readOnly && !VIEWING_TOOLS.has(tool) ? "select" : tool}
            boxShape={boxShape}
            onToolChange={setTool}
            onRequestFile={requestFile}
            onInteraction={clearTouched}
          />
        ) : (
          <div className="bp-room-empty">
            {file === null && state.problem === null && <p>The room's workspace has no boards yet.</p>}
            {!readOnly ? (
              <>
                <p className="bp-note">{file === null ? "Create one, and the whole room draws on it:" : "Pick another board, or create one:"}</p>
                <NewBoardForm onCreate={create} />
              </>
            ) : (
              file === null && <p className="bp-note">The room's owner or an approver can create one.</p>
            )}
          </div>
        )}
        {board && inspectorOpen && selection.size > 0 && (
          <Inspector board={board} selection={selection} readOnly={readOnly} apply={apply} select={setSelected} pickFile={(onPick) => !readOnly && setPicking({ title: "Pick the card's file", onPick })} />
        )}
      </div>
      {picking && (
        <FilePicker
          workspace={workspace}
          title={picking.title}
          onClose={() => setPicking(null)}
          onPick={(path) => {
            setPicking(null);
            picking.onPick(path);
          }}
        />
      )}
    </div>
  );
}
