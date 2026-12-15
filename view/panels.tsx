import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { diffCounts, hasChanges, type BoardDiff, type ChangeStatus } from "../core/diff.ts";
import { BOX_SHAPES, type BoxShape } from "../core/model.ts";
import { folderOf, isBoardFile, nameOf } from "../core/paths.ts";
import type { AppRecentFile, AppTaskState, GitRefs } from "../mirador/api.ts";
import type { Tool } from "./board/types.ts";
import { useDismiss } from "./controls.tsx";
import type { WorkspaceFiles } from "./fileContents.ts";
import { isViewableRef, OFF, type DiffStatus } from "./gitDiff.ts";

// --- Boards -------------------------------------------------------------------------------------------------------------

export interface BoardsMenuProps {
  current: string | undefined;
  recent: AppRecentFile[];
  workspace: WorkspaceFiles;
  /** Why boards can't be opened now, if they can't. */
  blocked: string | null;
  onOpen(file: string): void;
}

/** The boards to switch to: those opened lately, newest first, then the other boards of the workspace. */
export function BoardsMenu({ current, recent, workspace, blocked, onOpen }: BoardsMenuProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(anchor, open, close);
  const recentFiles = useMemo(() => {
    const files = [...recent].sort((one, other) => other.openedAt - one.openedAt).map(({ file }) => file);
    return current !== undefined && !files.includes(current) ? [current, ...files] : files;
  }, [recent, current]);
  const others = workspace.files.filter((file) => isBoardFile(file) && !recentFiles.includes(file)).sort();
  const item = (file: string, section: string) => (
    <button
      key={`${section}:${file}`}
      type="button"
      role="menuitem"
      className={`bp-menu-item${file === current ? " active" : ""}`}
      data-board={file}
      disabled={file === current || blocked !== null}
      title={blocked ?? file}
      onClick={() => {
        setOpen(false);
        onOpen(file);
      }}
    >
      <span>{nameOf(file)}</span>
      <span className="path">{folderOf(file) || "workspace root"}</span>
      {file === current && <span className="mark">open</span>}
    </button>
  );
  return (
    <div className="bp-popover-anchor" ref={anchor}>
      <button type="button" className="bp-button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        Boards ▾
      </button>
      {open && (
        <div className="bp-popover" role="menu" aria-label="Boards">
          {blocked && <p className="bp-note">{blocked}</p>}
          <h3>Recent</h3>
          {recentFiles.length === 0 ? <p className="bp-note">No boards opened yet.</p> : recentFiles.map((file) => item(file, "recent"))}
          <h3>In this workspace</h3>
          {!workspace.loaded && <p className="bp-note">Looking for boards…</p>}
          {workspace.loaded && others.length === 0 && <p className="bp-note">No other .board.json files.</p>}
          {others.map((file) => item(file, "workspace"))}
          {workspace.truncated && <p className="bp-note">The workspace has more files than were listed.</p>}
        </div>
      )}
    </div>
  );
}

// --- Ask the agent -------------------------------------------------------------------------------------------------------

export interface AskAgentProps {
  /** How many things are selected, for the placeholder. */
  selected?: number;
  onAsk(question: string): void;
  label?: string;
  title?: string;
  placeholder?: string;
  primary?: boolean;
}

/** "Ask agent": a question about what is selected (or what the props name), sent to the conversation. */
export function AskAgent({ selected = 0, onAsk, label = "Ask agent", title = "Ask the agent about the selection", placeholder, primary = true }: AskAgentProps) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const anchor = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(anchor, open, close);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  return (
    <div className="bp-popover-anchor" ref={anchor}>
      <button type="button" className={`bp-button${primary ? " primary" : ""}`} aria-expanded={open} title={title} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && (
        <div className="bp-popover right bp-ask" role="dialog" aria-label="Ask the agent">
          <input
            ref={input}
            aria-label="Question for the agent"
            placeholder={placeholder ?? (selected > 0 ? `Ask about the ${selected} selected…` : "Ask about this board…")}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing && question.trim() !== "") {
                event.preventDefault();
                onAsk(question.trim());
                setQuestion("");
                setOpen(false);
              }
            }}
          />
          <button
            type="button"
            className="bp-button primary"
            disabled={question.trim() === ""}
            onClick={() => {
              onAsk(question.trim());
              setQuestion("");
              setOpen(false);
            }}
          >
            Send
          </button>
        </div>
      )}
    </div>
  );
}

// --- Comparing with a git ref ---------------------------------------------------------------------------------------------

const shortSha = (commit: string) => commit.slice(0, 7);

export interface ComparePickerProps {
  refs: GitRefs;
  chosen: string;
  onChoose(ref: string): void;
}

/** "Compare": off, HEAD, main, the tags newest first, or any ref typed in. */
export function ComparePicker({ refs, chosen, onChoose }: ComparePickerProps) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const anchor = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(anchor, open, close);
  const pick = (ref: string) => {
    setOpen(false);
    setTyped("");
    onChoose(ref);
  };
  const wanted = typed.trim();
  const typedProblem = wanted !== "" && !isViewableRef(wanted) ? "A ref has no spaces or colons, and doesn't start with “-”." : null;
  const quick: { ref: string; label: string; detail?: string }[] = [
    { ref: OFF, label: "Off" },
    { ref: "HEAD", label: "HEAD", detail: refs.head ? shortSha(refs.head) : undefined },
    ...(refs.tags.some(({ name }) => name === "main") ? [] : [{ ref: "main", label: "main", detail: "branch" }]),
    ...refs.tags.map((tag) => ({ ref: tag.name, label: tag.name, detail: `tag · ${shortSha(tag.commit)}` })),
  ];
  const typedBefore = quick.some(({ ref }) => ref === chosen) ? [] : [{ ref: chosen, label: chosen, detail: "typed" }];
  const item = ({ ref, label, detail }: { ref: string; label: string; detail?: string }) => (
    <button key={ref} type="button" className={`bp-menu-item${ref === chosen ? " active" : ""}`} data-ref={ref} aria-pressed={ref === chosen} onClick={() => pick(ref)}>
      <span>{label}</span>
      {detail && <span className="path">{detail}</span>}
      {ref === chosen && <span className="mark">✓</span>}
    </button>
  );
  return (
    <div className="bp-popover-anchor" ref={anchor}>
      <button
        type="button"
        className={`bp-button${chosen === OFF ? "" : " on"}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Mark what changed on the board since a commit, branch or tag"
        onClick={() => setOpen(!open)}
      >
        {chosen === OFF ? "Compare ▾" : `Compare: ${chosen} ▾`}
      </button>
      {open && (
        <div className="bp-popover bp-compare" role="dialog" aria-label="Compare with">
          <h3>Compare with</h3>
          {[...quick, ...typedBefore].map(item)}
          <form
            className="bp-compare-ref"
            onSubmit={(event) => {
              event.preventDefault();
              if (wanted !== "" && typedProblem === null) pick(wanted);
            }}
          >
            <input autoFocus aria-label="Branch, tag or commit" placeholder="Another ref, e.g. HEAD~1" value={typed} onChange={(event) => setTyped(event.target.value)} />
            <button type="submit" className="bp-button" disabled={wanted === "" || typedProblem !== null}>
              Compare
            </button>
          </form>
          {typedProblem && <p className="bp-note">{typedProblem}</p>}
        </div>
      )}
    </div>
  );
}

const STATUS_MARKS: Record<ChangeStatus, string> = { added: "+", modified: "~", removed: "−" };

/** The changes in a list; picking one that is on the board selects it. */
function ChangesList({ diff, onSelect }: { diff: BoardDiff; onSelect(id: string): void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(anchor, open, close);
  return (
    <div className="bp-popover-anchor" ref={anchor}>
      <button type="button" className="bp-button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        Changes ▾
      </button>
      {open && (
        <div className="bp-popover right bp-changes" role="menu" aria-label="Changes">
          {diff.changes.map((change) => (
            <button
              key={`${change.target}:${change.id}`}
              type="button"
              role="menuitem"
              className={`bp-menu-item status-${change.status}`}
              data-change-id={change.id}
              disabled={change.status === "removed"}
              title={change.status === "removed" ? "Removed: it isn't on the board to select" : `Select it: ${change.summary}`}
              onClick={() => {
                setOpen(false);
                onSelect(change.id);
              }}
            >
              <span className="bp-change-mark" aria-hidden="true">
                {STATUS_MARKS[change.status]}
              </span>
              <span className="name">{change.name}</span>
              <span className="path">{change.status === "modified" ? change.summary : `${change.summary} ${change.target}`}</span>
            </button>
          ))}
          {diff.meta.length > 0 && <p className="bp-note">Board: {diff.meta.join(", ")}</p>}
        </div>
      )}
    </div>
  );
}

/** "+2 added, ~1 modified, −1 removed", each in its tone; "No changes vs HEAD"; "New board (not at HEAD)". */
function DiffSummary({ diff, refName }: { diff: BoardDiff; refName: string }) {
  if (diff.isNewFile) return <span className="bp-diff-summary new">New board (not at {refName})</span>;
  if (!hasChanges(diff)) return <span className="bp-diff-summary none">No changes vs {refName}</span>;
  const counts = diffCounts(diff);
  const parts = [
    ...(["added", "modified", "removed"] as const)
      .filter((status) => counts[status] > 0)
      .map((status) => (
        <span key={status} className={`count ${status}`} data-count={status}>
          {STATUS_MARKS[status]}
          {counts[status]} {status}
        </span>
      )),
    ...diff.meta.map((meta) => (
      <span key={meta} className="meta">
        {meta}
      </span>
    )),
  ];
  return (
    <span className="bp-diff-summary" title={counts.layoutOnly > 0 ? `${counts.layoutOnly} of the modified only moved or were resized` : undefined}>
      {parts.flatMap((part, index) => (index === 0 ? [part] : [", ", part]))}
    </span>
  );
}

export interface DiffBarProps {
  refName: string;
  commit: string | null;
  status: DiffStatus;
  showRemoved: boolean;
  onShowRemoved(show: boolean): void;
  onSelect(id: string): void;
  onAsk(question: string): void;
  onClose(): void;
}

/** The strip under the toolbar while the board is compared with a ref: what changed, and what to do about it. */
export function DiffBar({ refName, commit, status, showRemoved, onShowRemoved, onSelect, onAsk, onClose }: DiffBarProps) {
  const diff = status.state === "ready" ? status.diff : null;
  const removed = diff ? diffCounts(diff).removed : 0;
  return (
    <div className="bp-diffbar" role="region" aria-label="Comparison" data-diff-state={status.state}>
      <span className="bp-diff-ref">
        vs <b>{refName}</b>
        {commit && refName !== shortSha(commit) && <code>{shortSha(commit)}</code>}
      </span>
      {status.state === "loading" && <span className="bp-note">Reading the board at {refName}…</span>}
      {status.state === "failed" && (
        <span className="bp-diff-problem" role="status">
          {status.message}
        </span>
      )}
      {diff && <DiffSummary diff={diff} refName={refName} />}
      <span className="bp-spacer" />
      {diff && diff.changes.length > 0 && <ChangesList diff={diff} onSelect={onSelect} />}
      {removed > 0 && (
        <button type="button" className="bp-button" aria-pressed={showRemoved} title="Draw what was removed as faint ghosts" onClick={() => onShowRemoved(!showRemoved)}>
          Show removed
        </button>
      )}
      {diff && hasChanges(diff) && <AskAgent onAsk={onAsk} label="Ask about changes" title="Ask the agent about what changed since this ref" placeholder={`Ask about the changes since ${refName}…`} primary={false} />}
      <button type="button" className="bp-button" aria-label="Close comparison" title="Stop comparing" onClick={onClose}>
        ×
      </button>
    </div>
  );
}

// --- Toolbar --------------------------------------------------------------------------------------------------------------

export const TOOL_KEYS: Record<string, Tool> = { v: "select", h: "hand", b: "box", g: "container", s: "sticky", f: "file", t: "text", a: "connect" };

const TOOL_BUTTONS: { tool: Tool; label: string; icon: string; key: string }[] = [
  { tool: "select", label: "Select", icon: "↖", key: "V" },
  { tool: "hand", label: "Hand", icon: "✋", key: "H" },
  { tool: "box", label: "Box", icon: "▭", key: "B" },
  { tool: "container", label: "Container", icon: "⬚", key: "G" },
  { tool: "sticky", label: "Sticky note", icon: "🗒", key: "S" },
  { tool: "file", label: "File card", icon: "📄", key: "F" },
  { tool: "text", label: "Text", icon: "T", key: "T" },
  { tool: "connect", label: "Arrow", icon: "↗", key: "A" },
];

export interface ToolbarProps {
  tool: Tool;
  onTool(tool: Tool): void;
  boxShape: BoxShape;
  onBoxShape(shape: BoxShape): void;
  readOnly: boolean;
  snapToGrid: boolean;
  onSnap(on: boolean): void;
  layoutTarget: { id: string; label: string } | null;
  onLayout(direction: "right" | "down", parentId?: string): void;
  taskRunning: boolean;
  /** Without it, as in a room tab, the toolbar has no Export to Excalidraw. */
  onExport?(): void;
  /** Without it, as in a room tab, the toolbar has no Import…. */
  onImport?(): void;
  inspectorOpen: boolean;
  onInspector(open: boolean): void;
}

export function Toolbar(props: ToolbarProps) {
  const { tool, readOnly } = props;
  const [layoutOpen, setLayoutOpen] = useState(false);
  const layoutAnchor = useRef<HTMLDivElement>(null);
  const closeLayout = useCallback(() => setLayoutOpen(false), []);
  useDismiss(layoutAnchor, layoutOpen, closeLayout);
  const layout = (direction: "right" | "down", parentId?: string) => {
    setLayoutOpen(false);
    props.onLayout(direction, parentId);
  };
  return (
    <div className="bp-toolbar" role="toolbar" aria-label="Board tools">
      {TOOL_BUTTONS.filter((button) => !readOnly || button.tool === "select" || button.tool === "hand").map((button) => (
        <button key={button.tool} type="button" className="bp-button bp-tool" aria-label={button.label} aria-pressed={tool === button.tool} title={`${button.label} (${button.key})`} onClick={() => props.onTool(button.tool)}>
          <span aria-hidden="true">{button.icon}</span>
          <kbd>{button.key}</kbd>
        </button>
      ))}
      {!readOnly && (
        <>
          <select aria-label="Box shape" title="The shape new boxes get" value={props.boxShape} onChange={(event) => props.onBoxShape(event.target.value as BoxShape)}>
            {BOX_SHAPES.map((shape) => (
              <option key={shape} value={shape}>
                {shape}
              </option>
            ))}
          </select>
          <span className="sep" />
          <button type="button" className="bp-button" aria-pressed={props.snapToGrid} title="Snap to the grid while dragging" onClick={() => props.onSnap(!props.snapToGrid)}>
            Snap
          </button>
          <div className="bp-popover-anchor" ref={layoutAnchor}>
            <button type="button" className="bp-button" aria-haspopup="menu" aria-expanded={layoutOpen} onClick={() => setLayoutOpen(!layoutOpen)}>
              Auto layout ▾
            </button>
            {layoutOpen && (
              <div className="bp-popover" role="menu" aria-label="Auto layout">
                <button type="button" role="menuitem" className="bp-menu-item" onClick={() => layout("right")}>
                  Left to right
                </button>
                <button type="button" role="menuitem" className="bp-menu-item" onClick={() => layout("down")}>
                  Top to bottom
                </button>
                {props.layoutTarget && (
                  <button type="button" role="menuitem" className="bp-menu-item" onClick={() => layout("right", props.layoutTarget!.id)}>
                    Inside “{props.layoutTarget.label || props.layoutTarget.id}”
                  </button>
                )}
              </div>
            )}
          </div>
          {(props.onExport || props.onImport) && <span className="sep" />}
          {props.onExport && (
            <button type="button" className="bp-button" disabled={props.taskRunning} title="Write the board as an .excalidraw file next to it" onClick={props.onExport}>
              Export to Excalidraw
            </button>
          )}
          {props.onImport && (
            <button type="button" className="bp-button" title="Bring in an Excalidraw drawing" onClick={props.onImport}>
              Import…
            </button>
          )}
        </>
      )}
      <span className="bp-spacer" />
      <button type="button" className="bp-button" aria-pressed={props.inspectorOpen} onClick={() => props.onInspector(!props.inspectorOpen)}>
        Inspector
      </button>
    </div>
  );
}

// --- Picking a file ---------------------------------------------------------------------------------------------------------

/** A searchable list of the workspace's files; Enter picks the first match. */
export function FilePicker({ workspace, onPick, onClose, title = "Pick a file for the card" }: { workspace: WorkspaceFiles; onPick(path: string): void; onClose(): void; title?: string }) {
  const [query, setQuery] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  useDismiss(dialog, true, onClose);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = workspace.files.filter((file) => words.every((word) => file.toLowerCase().includes(word))).slice(0, 200);
  return (
    <div className="bp-modal">
      <div className="bp-dialog bp-picker" role="dialog" aria-label={title} ref={dialog}>
        <h2>{title}</h2>
        <input
          autoFocus
          aria-label="Search files"
          placeholder="Search the workspace's files"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && matches[0]) {
              event.preventDefault();
              onPick(matches[0]);
            }
          }}
        />
        <div className="list" role="listbox" aria-label="Files">
          {matches.map((file) => (
            <button key={file} type="button" role="option" aria-selected={false} className="bp-menu-item" data-file={file} onClick={() => onPick(file)}>
              <span>{nameOf(file)}</span>
              <span className="path">{folderOf(file)}</span>
            </button>
          ))}
          {workspace.loaded && matches.length === 0 && <p className="bp-note">No file matches.</p>}
          {!workspace.loaded && <p className="bp-note">Listing the files…</p>}
          {workspace.error && <p className="bp-note">The files can't be listed: {workspace.error}</p>}
        </div>
      </div>
    </div>
  );
}

// --- Importing an Excalidraw drawing -------------------------------------------------------------------------------------------

export interface ImportDialogProps {
  workspace: WorkspaceFiles;
  readWorkspaceFile(path: string): Promise<string>;
  onImport(text: string, mode: "add" | "replace"): void;
  onClose(): void;
}

/** Brings in an .excalidraw drawing: one of the workspace's, one from this computer, or pasted. */
export function ImportDialog({ workspace, readWorkspaceFile, onImport, onClose }: ImportDialogProps) {
  const [mode, setMode] = useState<"add" | "replace">("add");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  useDismiss(dialog, true, onClose);
  const drawings = workspace.files.filter((file) => file.endsWith(".excalidraw"));
  const bring = (drawing: string) => {
    onImport(drawing, mode);
    onClose();
  };
  return (
    <div className="bp-modal">
      <div className="bp-dialog" role="dialog" aria-label="Import an Excalidraw drawing" ref={dialog}>
        <h2>Import an Excalidraw drawing</h2>
        <div>
          <label className="choice">
            <input type="radio" name="bp-import-mode" checked={mode === "add"} onChange={() => setMode("add")} /> Add to the board
          </label>
          <label className="choice">
            <input type="radio" name="bp-import-mode" checked={mode === "replace"} onChange={() => setMode("replace")} /> Replace the board
          </label>
        </div>
        {drawings.length > 0 && <h3 className="bp-note">From the workspace</h3>}
        {drawings.map((file) => (
          <button
            key={file}
            type="button"
            className="bp-menu-item"
            data-file={file}
            onClick={() =>
              readWorkspaceFile(file).then(bring, (error: Error) => setProblem(`${file} can't be read: ${error.message}`))
            }
          >
            <span>{nameOf(file)}</span>
            <span className="path">{folderOf(file)}</span>
          </button>
        ))}
        <p className="bp-note">
          From this computer: <input type="file" aria-label="Excalidraw file" accept=".excalidraw,.json,application/json" onChange={(event) => event.target.files?.[0]?.text().then(bring, (error: Error) => setProblem(error.message))} />
        </p>
        <textarea aria-label="Excalidraw JSON" placeholder="…or paste the drawing's JSON here" value={text} onChange={(event) => setText(event.target.value)} />
        {problem && <p className="bp-note">{problem}</p>}
        <div className="actions">
          <button type="button" className="bp-button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="bp-button primary" disabled={text.trim() === ""} onClick={() => bring(text)}>
            Import
          </button>
        </div>
      </div>
    </div>
  );
}

// --- Banners ---------------------------------------------------------------------------------------------------------------------

export function ProblemBanner({ problem, fileProblem }: { problem: string | null; fileProblem?: "gone" | "unreadable" }) {
  if (problem === null && !fileProblem) return null;
  const why = fileProblem === "gone" ? "The board's file was deleted or moved." : fileProblem === "unreadable" ? "The board's file can't be read." : problem;
  return (
    <div className="bp-banner problem" role="alert">
      <span className="grow">
        {why} {fileProblem === "gone" ? "The board is read-only until the file is back, or opened again." : "The board is read-only until the file reads again."}
      </span>
    </div>
  );
}

export function TaskBanner({ task, onStop }: { task: AppTaskState | null; onStop(): void }) {
  const [dismissed, setDismissed] = useState<number | null>(null);
  if (!task || task.runId === dismissed) return null;
  const close = (
    <button type="button" className="bp-button" aria-label="Dismiss" onClick={() => setDismissed(task.runId)}>
      ×
    </button>
  );
  if (task.state === "running") {
    const known = task.done !== null;
    return (
      <div className="bp-banner task" role="status" data-task-state="running">
        <span className="grow">
          {task.title}
          {task.text ? ` — ${task.text}` : "…"}
        </span>
        <span className={`bp-progress${known ? "" : " indeterminate"}`} aria-label="Progress">
          <span style={{ width: `${Math.round((task.done ?? 0) * 100)}%` }} />
        </span>
        <button type="button" className="bp-button" onClick={onStop}>
          Stop
        </button>
      </div>
    );
  }
  if (task.state === "done")
    return (
      <div className="bp-banner done" role="status" data-task-state="done">
        <span className="grow">{task.summary ?? `${task.title}: done.`}</span>
        {close}
      </div>
    );
  return (
    <div className="bp-banner failed" role="status" data-task-state={task.state}>
      <span className="grow">{task.state === "stopped" ? `${task.title}: stopped.` : `${task.title} failed: ${task.problem ?? "no reason given"}`}</span>
      {close}
    </div>
  );
}
