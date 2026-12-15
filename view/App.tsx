import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_SIZES, type BoardDocument, type BoxShape, type Viewport } from "../core/model.ts";
import { describeDiff, diffDecorations } from "../core/diff.ts";
import { takenIds } from "../core/ids.ts";
import { addNodeOperation } from "../core/interaction.ts";
import { nameOf, workspacePathToRelative } from "../core/paths.ts";
import { selectionSummary } from "../core/selection.ts";
import { parseViews, rememberView, viewOf } from "../core/viewport.ts";
import type { AppDocumentState, MiradorBridge } from "../mirador/api.ts";
import { BoardCanvas } from "./board/BoardCanvas.tsx";
import type { FilePlacement, Tool } from "./board/types.ts";
import { CommitInput } from "./controls.tsx";
import { useFileContents, useWorkspaceFiles } from "./fileContents.ts";
import { OFF, useGitDiff, type GitDiff } from "./gitDiff.ts";
import { Inspector } from "./Inspector.tsx";
import { AskAgent, BoardsMenu, ComparePicker, DiffBar, FilePicker, ImportDialog, ProblemBanner, TaskBanner, Toolbar, TOOL_KEYS } from "./panels.tsx";

const VIEWS_KEY = "blueprint:views";
const INSPECTOR_KEY = "blueprint:inspector";
const VIEW_SAVED_AFTER_MS = 300;
const NOTICE_MS = 6000;

type State = AppDocumentState<BoardDocument>;

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement);

/** Settings are small, but the host's storage is shared and can be full: the view then just forgets them. */
function store(storage: Storage, key: string, value: string) {
  try {
    storage.setItem(key, value);
  } catch {
    // Nothing to do.
  }
}

const isExcalidraw = (text: string) => {
  try {
    const parsed = JSON.parse(text) as { type?: unknown; elements?: unknown };
    return typeof parsed === "object" && parsed !== null && Array.isArray(parsed.elements) && typeof parsed.type === "string" && parsed.type.startsWith("excalidraw");
  } catch {
    return false;
  }
};

/** The Blueprint app view: the board's canvas, its tools and inspector, and what it tells Mirador. */
export function App({ mirador }: { mirador: MiradorBridge<BoardDocument> }) {
  const [state, setState] = useState<State | null>(null);
  useEffect(() => mirador.onState(setState), [mirador]);
  const gitDiff = useGitDiff(mirador, state?.file, state?.document);
  if (!state) return <div className="bp-empty">Opening the board…</div>;
  return <BoardApp key={state.documentId} mirador={mirador} state={state} gitDiff={gitDiff} />;
}

function BoardApp({ mirador, state, gitDiff }: { mirador: MiradorBridge<BoardDocument>; state: State; gitDiff: GitDiff }) {
  const board = state.document;
  const readOnly = state.problem !== null || state.fileProblem !== undefined;
  const taskRunning = state.task?.state === "running";
  const [selected, setSelected] = useState<string[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [boxShape, setBoxShape] = useState<BoxShape>("rect");
  const [inspectorOpen, setInspectorOpen] = useState(() => mirador.storage.getItem(INSPECTOR_KEY) !== "closed");
  const [picking, setPicking] = useState<{ title: string; onPick(path: string): void } | null>(null);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [touched, setTouched] = useState<{ seq: number; ids: string[] } | null>(null);
  const firstSeq = useRef(state.lastChange?.seq ?? 0);
  const reported = useRef<string | null | undefined>(undefined);
  const fileContentOf = useFileContents(mirador, state.file);
  const workspace = useWorkspaceFiles(mirador);

  const selection = useMemo(() => {
    const present = new Set([...board.nodes, ...board.edges].map(({ id }) => id));
    return new Set(selected.filter((id) => present.has(id)));
  }, [selected, board]);

  const apply = useCallback((operation: object) => mirador.apply(operation), [mirador]);

  const showNotice = useCallback((message: string) => setNotice(message), []);
  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // --- What is selected, for the agent ------------------------------------------------------------------------------------

  useEffect(() => {
    const summary = selectionSummary(board, selection);
    if (summary === reported.current) return;
    reported.current = summary;
    mirador.select(summary);
  }, [mirador, board, selection]);

  const ask = (question: string) => {
    const summary = selectionSummary(board, selection);
    reported.current = summary;
    mirador.select(summary);
    const prompt = summary === null ? `About the board ${state.file ?? board.title}: ${question}` : question;
    mirador.prompt(prompt).then(
      () => setNotice(null),
      (error: Error) => showNotice(`The question wasn't sent: ${error.message}`),
    );
  };

  // --- What the agent just changed ---------------------------------------------------------------------------------------------

  const lastChange = state.lastChange;
  useEffect(() => {
    if (!lastChange || lastChange.seq <= firstSeq.current) return;
    if (lastChange.author.kind === "agent" && !lastChange.undone && lastChange.touched.length > 0) setTouched({ seq: lastChange.seq, ids: lastChange.touched });
    else if (lastChange.undone) setTouched((current) => (current?.seq === lastChange.seq ? null : current));
  }, [lastChange?.seq, lastChange?.undone]);
  const clearTouched = useCallback(() => setTouched((current) => (current === null ? current : null)), []);

  // --- The comparison with a git ref -------------------------------------------------------------------------------------------

  const diff = gitDiff.status.state === "ready" ? gitDiff.status.diff : null;
  const comparing = gitDiff.available && gitDiff.chosen !== OFF;
  const decorations = useMemo(() => diffDecorations(diff, touched, { ref: gitDiff.chosen, showRemoved: gitDiff.showRemoved }), [diff, touched, gitDiff.chosen, gitDiff.showRemoved]);
  const askAboutDiff = (question: string) => {
    if (!diff) return;
    mirador.prompt(`${question}\n\n${describeDiff(diff, gitDiff.chosen, state.file)}`).then(
      () => setNotice(null),
      (error: Error) => showNotice(`The question wasn't sent: ${error.message}`),
    );
  };

  // --- The view of the board, kept per board in the app's storage (never in the board itself) -------------------------------------

  const initialViewport = useMemo<Viewport | null>(() => (state.file ? viewOf(parseViews(mirador.storage.getItem(VIEWS_KEY)), state.file) : undefined) ?? board.viewport ?? null, []);
  const pendingView = useRef<Viewport | null>(null);
  const viewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveView = useCallback(() => {
    if (viewTimer.current) clearTimeout(viewTimer.current);
    viewTimer.current = null;
    const view = pendingView.current;
    pendingView.current = null;
    if (!view || !state.file) return;
    store(mirador.storage, VIEWS_KEY, JSON.stringify(rememberView(parseViews(mirador.storage.getItem(VIEWS_KEY)), state.file, view)));
  }, [mirador, state.file]);
  const onViewportChange = useCallback(
    (view: Viewport) => {
      pendingView.current = view;
      if (viewTimer.current) clearTimeout(viewTimer.current);
      viewTimer.current = setTimeout(saveView, VIEW_SAVED_AFTER_MS);
    },
    [saveView],
  );
  useEffect(() => {
    window.addEventListener("pagehide", saveView);
    return () => {
      window.removeEventListener("pagehide", saveView);
      saveView();
    };
  }, [saveView]);

  // --- Tools, files, boards ---------------------------------------------------------------------------------------------------------

  const requestFile = useCallback(
    (placement: FilePlacement) => {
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

  const openBoard = (file: string) => {
    mirador.open(file).catch((error: Error) => showNotice(`${file} can't be opened: ${error.message}`));
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey || readOnly) return;
      const chosen = TOOL_KEYS[event.key.toLowerCase()];
      if (chosen && !event.repeat) setTool(chosen);
    };
    const onPaste = (event: ClipboardEvent) => {
      if (isTyping(event.target) || readOnly) return;
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (!isExcalidraw(text)) return;
      event.preventDefault();
      apply({ op: "import_excalidraw", excalidraw: text, mode: "add" });
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onPaste);
    };
  }, [readOnly, apply]);

  const singleContainer = selection.size === 1 ? board.nodes.find((node) => selection.has(node.id) && node.kind === "container") : undefined;
  const showInspector = inspectorOpen && selection.size > 0;

  return (
    <div className="bp-app" data-theme-ready="">
      <header className="bp-topbar">
        <CommitInput
          className="bp-title"
          aria-label="Board title"
          value={board.title}
          disabled={readOnly}
          size={Math.max(8, Math.min(40, board.title.length + 2))}
          onCommit={(title) => apply({ op: "set_meta", title })}
        />
        <span className="bp-file" title={state.file}>
          {state.file ?? ""}
        </span>
        <BoardsMenu current={state.file} recent={state.recentFiles ?? []} workspace={workspace} blocked={taskRunning ? "Boards can't be switched while a task runs." : null} onOpen={openBoard} />
        {gitDiff.available && gitDiff.refs && <ComparePicker refs={gitDiff.refs} chosen={gitDiff.chosen} onChoose={gitDiff.choose} />}
        <span className="bp-spacer" />
        {notice && (
          <span className="bp-file" role="status">
            {notice}
          </span>
        )}
        <AskAgent selected={selection.size} onAsk={ask} />
      </header>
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
        taskRunning={taskRunning}
        onExport={() => mirador.run("export_excalidraw")}
        onImport={() => setImporting(true)}
        inspectorOpen={inspectorOpen}
        onInspector={(open) => {
          setInspectorOpen(open);
          store(mirador.storage, INSPECTOR_KEY, open ? "open" : "closed");
        }}
      />
      {comparing && (
        <DiffBar
          refName={gitDiff.chosen}
          commit={gitDiff.commit}
          status={gitDiff.status}
          showRemoved={gitDiff.showRemoved}
          onShowRemoved={gitDiff.setShowRemoved}
          onSelect={(id) => setSelected([id])}
          onAsk={askAboutDiff}
          onClose={() => gitDiff.choose(OFF)}
        />
      )}
      <ProblemBanner problem={state.problem} fileProblem={state.fileProblem} />
      <TaskBanner task={state.task} onStop={() => mirador.stopTask()} />
      <div className="bp-main">
        <BoardCanvas
          board={board}
          readOnly={readOnly}
          selection={selection}
          onSelectionChange={setSelected}
          onCommit={apply}
          initialViewport={initialViewport}
          onViewportChange={onViewportChange}
          decorations={decorations}
          fileContentOf={fileContentOf}
          tool={readOnly && tool !== "hand" ? "select" : tool}
          boxShape={boxShape}
          onToolChange={setTool}
          onRequestFile={requestFile}
          onInteraction={clearTouched}
        />
        {showInspector && (
          <Inspector
            board={board}
            selection={selection}
            readOnly={readOnly}
            apply={apply}
            select={setSelected}
            pickFile={(onPick) => setPicking({ title: "Pick the card's file", onPick })}
          />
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
      {importing && (
        <ImportDialog
          workspace={workspace}
          readWorkspaceFile={(path) => mirador.readFile(workspacePathToRelative(state.file, path)).then((blob) => blob.text())}
          onImport={(excalidraw, mode) => apply({ op: "import_excalidraw", excalidraw, mode })}
          onClose={() => setImporting(false)}
        />
      )}
    </div>
  );
}
