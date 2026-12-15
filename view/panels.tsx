import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BOX_SHAPES, type BoxShape } from "../core/model.ts";
import { folderOf, isBoardFile, nameOf } from "../core/paths.ts";
import type { AppRecentFile, AppTaskState } from "../mirador/api.ts";
import type { Tool } from "./board/types.ts";
import { useDismiss } from "./controls.tsx";
import type { WorkspaceFiles } from "./fileContents.ts";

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

/** "Ask agent": a question about what is selected, sent to the conversation. */
export function AskAgent({ selected, onAsk }: { selected: number; onAsk(question: string): void }) {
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
      <button type="button" className="bp-button primary" aria-expanded={open} title="Ask the agent about the selection" onClick={() => setOpen(!open)}>
        Ask agent
      </button>
      {open && (
        <div className="bp-popover right bp-ask" role="dialog" aria-label="Ask the agent">
          <input
            ref={input}
            aria-label="Question for the agent"
            placeholder={selected > 0 ? `Ask about the ${selected} selected…` : "Ask about this board…"}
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
  onExport(): void;
  onImport(): void;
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
          <span className="sep" />
          <button type="button" className="bp-button" disabled={props.taskRunning} title="Write the board as an .excalidraw file next to it" onClick={props.onExport}>
            Export to Excalidraw
          </button>
          <button type="button" className="bp-button" title="Bring in an Excalidraw drawing" onClick={props.onImport}>
            Import…
          </button>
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
