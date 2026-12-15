import type { ServerWebSocket } from "bun";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { BoardDocument } from "../core/model.ts";
import host from "../host.ts";
import type { AppAuthor, AppChange, AppDocumentState, AppRecentFile, AppTask, AppTaskState } from "../mirador/api.ts";
import { makeFixtureWorkspace } from "./fixtures.ts";
import { changedSince, fileAt, gitRefsOf } from "./git.ts";
import { startRoomSimulation, type RoomSimulation } from "./room.ts";

const ROOT = join(import.meta.dir, "..");
const VIEW_JS = join(ROOT, "dist", "view.js");
const PAGE_HTML = join(import.meta.dir, "page.html");
const THEME_JS = join(import.meta.dir, "theme.js");
const WORKSPACE_ID = "ws-harness";

export interface AppliedOperation {
  operation: Record<string, unknown>;
  author: AppAuthor["kind"];
  /** Why the host refused it; absent when it was applied. */
  error?: string;
}

export interface Harness {
  origin: string;
  folder: string;
  /** Every operation the view or a test applied, refused ones too, oldest first. */
  applied: AppliedOperation[];
  /** What the view passed to mirador.select, oldest first. */
  selections: (string | null)[];
  prompts: string[];
  /** The files the view asked to open. */
  opens: string[];
  /** The paths the view read with mirador.readFile, as it gave them (relative to the board's folder). */
  reads: string[];
  /** What the view read with mirador.readFileAt, oldest first. */
  gitReads: { ref: string; path: string }[];
  /** The tasks the view ran, and how often it stopped one. */
  runs: string[];
  stops: number;
  /** The app's storage, as the view left it. */
  storage: Map<string, string>;
  state(): AppDocumentState<BoardDocument>;
  /** Opens a board as Mirador would, with a fresh history; `restore` first puts the fixture's file back. */
  load(file: string, options?: { restore?: boolean }): void;
  /** Applies an operation as the agent, as app_apply does. */
  applyAsAgent(operation: Record<string, unknown>): AppChange;
  /** Takes back the last change, as the app tab's undo does. */
  undo(): void;
  /** Tells the views the workspace's files may have changed. */
  filesChanged(): void;
  /** Tells the views HEAD or the tags may have moved, as Mirador does once a view asked for the refs. */
  gitChanged(): void;
  /** Starts a task as the agent's app_run does. */
  startTask(name: string): void;
  /** Says the board's file is gone, as when it is deleted outside Mirador; null puts it back. */
  setFileProblem(problem: "gone" | null): void;
  /** Says the board's file stopped parsing after an edit made outside Mirador, keeping the last board it read; null clears it. */
  setProblem(problem: string | null): void;
  /** Blueprint's room tab in a room on the same workspace, served at /room (?readOnly=1 for a member's view). */
  room: RoomSimulation;
  stop(): void;
}

/** Tasks only the harness has, for the banner: one reports progress and runs until it is stopped, one fails. */
const HARNESS_TASKS: Record<string, AppTask<BoardDocument>> = {
  broken_check: {
    title: "Check the board",
    run: async () => {
      throw new Error("The board has no start node");
    },
  },
  slow_check: {
    title: "Check the board slowly",
    run: ({ progress, signal }) =>
      new Promise((done, failed) => {
        progress(0.4, "Looking at the edges");
        const timer = setTimeout(() => done("Checked"), 60_000);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          failed(new Error("Stopped"));
        });
      }),
  },
};

function listFiles(folder: string): string[] {
  const found: string[] = [];
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      if (name === ".git" || name === "node_modules") continue;
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.push(relative(folder, path).split(sep).join("/"));
    }
  };
  walk(folder);
  return found.sort();
}

/**
 * Serves Blueprint's view against its real host code, with an in-memory stand-in for Mirador's side of an app: one open
 * document, its history, recent files, the app's storage, and `window.mirador`'s calls, recorded for the tests.
 */
export function startHarness(folder: string, port = 0): Harness {
  const sockets = new Set<ServerWebSocket<unknown>>();
  const applied: AppliedOperation[] = [];
  const selections: (string | null)[] = [];
  const prompts: string[] = [];
  const opens: string[] = [];
  const runs: string[] = [];
  const reads: string[] = [];
  const gitReads: { ref: string; path: string }[] = [];
  const storage = new Map<string, string>();
  let stops = 0;
  let documentCount = 0;
  let seq = 0;
  let filesChange = 0;
  let gitChange = 0;
  let gitAsked = false;
  let recentFiles: AppRecentFile[] = [];
  let runId = 0;
  let abort: AbortController | null = null;
  const undoStack: { change: AppChange; inverse: unknown }[] = [];

  let current = {
    documentId: "",
    file: "",
    document: host.create!(),
    history: [] as AppChange[],
    problem: null as string | null,
    fileProblem: undefined as "gone" | undefined,
    task: null as AppTaskState | null,
  };

  const state = (): AppDocumentState<BoardDocument> => ({
    documentId: current.documentId,
    workspaceId: WORKSPACE_ID,
    app: "blueprint",
    file: current.file,
    filesChange,
    gitChange,
    document: current.document,
    lastChange: current.history.at(-1) ?? null,
    problem: current.problem,
    ...(current.fileProblem ? { fileProblem: current.fileProblem } : {}),
    history: current.history,
    recentFiles,
    task: current.task,
  });

  const broadcast = (message: unknown) => {
    const text = JSON.stringify(message);
    for (const socket of sockets) socket.send(text);
  };
  const changed = () => broadcast({ type: "state", state: state() });
  const room = startRoomSimulation(folder, broadcast);
  const filesChanged = () => {
    filesChange++;
    broadcast({ type: "state", state: state() });
    broadcast({ type: "files" });
  };
  const gitChanged = () => {
    if (!gitAsked) return;
    gitChange++;
    broadcast({ type: "state", state: state() });
    broadcast({ type: "git" });
  };

  const insideWorkspace = (path: string) => {
    const resolved = resolve(path);
    return resolved === folder || resolved.startsWith(`${folder}${sep}`);
  };

  const load = (file: string, { restore = false } = {}) => {
    if (restore) {
      const fixtures = makeFixtureWorkspace();
      try {
        writeFileSync(join(folder, file), readFileSync(join(fixtures.folder, file)));
      } finally {
        fixtures.remove();
      }
    }
    const path = join(folder, file);
    current = {
      documentId: `doc-${++documentCount}`,
      file,
      document: existsSync(path) ? host.parse(readFileSync(path, "utf8")) : host.create!(file),
      history: [],
      problem: null,
      fileProblem: undefined,
      task: null,
    };
    undoStack.length = 0;
    recentFiles = [{ file, openedAt: Date.now() + documentCount }, ...recentFiles.filter((recent) => recent.file !== file)].slice(0, 10);
    changed();
  };

  const apply = (operation: Record<string, unknown>, author: AppAuthor): AppChange => {
    try {
      const result = host.apply(current.document, operation, author);
      current.document = result.document;
      writeFileSync(join(folder, current.file), host.serialize(result.document));
      const change: AppChange = { seq: ++seq, author, summary: result.summary, touched: result.touched ?? [], at: Date.now() };
      current.history = [...current.history, change].slice(-50);
      undoStack.push({ change, inverse: result.inverse });
      applied.push({ operation, author: author.kind });
      changed();
      return change;
    } catch (error) {
      applied.push({ operation, author: author.kind, error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  };

  const tasks = { ...host.tasks, ...HARNESS_TASKS };
  const startTask = (name: string, author: AppAuthor) => {
    const task = tasks[name];
    if (!task) throw new Error(`No task ${name}`);
    if (current.task?.state === "running") throw new Error("A task is running");
    const documentFolder = join(folder, dirname(current.file));
    const run: AppTaskState = { name, title: task.title, runId: ++runId, state: "running", author, done: null, text: null, summary: null, problem: null, startedAt: Date.now(), endedAt: null };
    current.task = run;
    abort = new AbortController();
    const finish = (fields: Partial<AppTaskState>) => {
      current.task = { ...run, ...current.task, ...fields, endedAt: Date.now() };
      abort = null;
      changed();
      filesChanged();
    };
    changed();
    task
      .run({
        document: current.document,
        file: (path) => {
          const resolved = resolve(documentFolder, path);
          if (!insideWorkspace(resolved)) throw new Error(`${path} leads out of the board's folder`);
          return resolved;
        },
        documentFolder,
        workspaceFolder: folder,
        pluginFolder: ROOT,
        author,
        apply: async (operation) => apply(operation as Record<string, unknown>, author),
        progress: (done, text) => {
          current.task = { ...current.task!, done, text: text ?? null };
          changed();
        },
        signal: abort.signal,
      })
      .then(
        (summary) => finish({ state: "done", summary, done: 1 }),
        (error: Error) => finish(abort?.signal.aborted ? { state: "stopped" } : { state: "failed", problem: error.message }),
      );
  };

  const page = () =>
    readFileSync(PAGE_HTML, "utf8").replace("__CONFIG__", JSON.stringify({ workspaceId: WORKSPACE_ID, storage: [...storage] }).replace(/</g, "\\u003c"));

  const reply = (body: unknown, status = 200) => Response.json(body, { status });
  // A refused read answers 200 with the reason in a header: a 4xx would log a console error the specs count as the view's.
  const refusedRead = (reason: string) => new Response(null, { headers: { "x-read-error": reason } });
  const refusedGit = (error: unknown) => refusedRead(error instanceof Error ? error.message : String(error));
  const you: AppAuthor = { kind: "you" };

  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    async fetch(request, server) {
      const url = new URL(request.url);
      const { pathname } = url;
      if (pathname === "/ws") return server.upgrade(request) ? undefined : new Response("Expected a WebSocket", { status: 400 });
      if (pathname === "/") return new Response(page(), { headers: { "content-type": "text/html" } });
      if (pathname === "/view.js") return new Response(Bun.file(VIEW_JS), { headers: { "content-type": "text/javascript" } });
      if (pathname === "/theme.js") return new Response(Bun.file(THEME_JS), { headers: { "content-type": "text/javascript" } });
      if (pathname === "/room" || pathname.startsWith("/room/") || pathname === "/room-view.js") return (await room.handle(request, url)) ?? new Response("not found", { status: 404 });
      if (pathname === "/files") return reply({ files: listFiles(folder), truncated: false });
      if (pathname === "/git/refs") {
        gitAsked = true;
        return reply(gitRefsOf(folder));
      }
      if (pathname === "/git/file") {
        const ref = url.searchParams.get("ref") ?? "";
        const path = url.searchParams.get("path") ?? "";
        gitReads.push({ ref, path });
        try {
          const bytes = fileAt(folder, ref, path);
          return bytes === null ? new Response(null, { headers: { "x-git-absent": "1" } }) : new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]));
        } catch (error) {
          return refusedGit(error);
        }
      }
      if (pathname === "/git/changed") {
        try {
          return reply(changedSince(folder, url.searchParams.get("ref") ?? ""));
        } catch (error) {
          return refusedGit(error);
        }
      }
      if (pathname === "/read") {
        const path = url.searchParams.get("path") ?? "";
        reads.push(path);
        const resolved = resolve(folder, dirname(current.file), path);
        if (!insideWorkspace(resolved)) return refusedRead(`${path} leads out of the workspace`);
        if (!existsSync(resolved) || statSync(resolved).isDirectory()) return refusedRead(`${path} doesn't exist`);
        return new Response(Bun.file(resolved));
      }
      if (request.method !== "POST") return new Response("not found", { status: 404 });
      const body = (await request.json()) as Record<string, any>;
      try {
        switch (pathname) {
          case "/apply":
            apply(body.operation, you);
            return reply({ ok: true });
          case "/select":
            selections.push(body.selection);
            return reply({ ok: true });
          case "/prompt":
            prompts.push(String(body.text));
            return reply({ ok: true });
          case "/storage":
            if (body.clear) storage.clear();
            else if (body.value === null) storage.delete(body.key);
            else storage.set(body.key, String(body.value));
            return reply({ ok: true });
          case "/open": {
            const file = String(body.file);
            opens.push(file);
            if (current.task?.state === "running") return reply({ error: "A task is running on this board; wait for it, or stop it." });
            if (!existsSync(join(folder, file))) return reply({ error: `${file} doesn't exist` });
            load(file);
            return reply({ ok: true });
          }
          case "/run":
            runs.push(String(body.task));
            startTask(String(body.task), you);
            return reply({ ok: true });
          case "/stop":
            stops++;
            abort?.abort();
            return reply({ ok: true });
        }
      } catch (error) {
        return reply({ error: error instanceof Error ? error.message : String(error) });
      }
      return new Response("not found", { status: 404 });
    },
    websocket: {
      open(socket) {
        sockets.add(socket);
        if (current.documentId !== "") socket.send(JSON.stringify({ type: "state", state: state() }));
      },
      message() {},
      close(socket) {
        sockets.delete(socket);
      },
    },
  });

  return {
    origin: `http://127.0.0.1:${server.port}`,
    folder,
    applied,
    selections,
    prompts,
    opens,
    runs,
    reads,
    gitReads,
    get stops() {
      return stops;
    },
    storage,
    state,
    load,
    applyAsAgent: (operation) => apply(operation, { kind: "agent", conversationId: "conversation-1", turnSeq: 1 }),
    undo() {
      const last = undoStack.pop();
      if (!last) return;
      const result = host.apply(current.document, last.inverse, you);
      current.document = result.document;
      writeFileSync(join(folder, current.file), host.serialize(result.document));
      current.history = current.history.map((change) => (change.seq === last.change.seq ? { ...change, undone: true } : change));
      changed();
    },
    filesChanged,
    gitChanged,
    startTask: (name) => startTask(name, { kind: "agent", conversationId: "conversation-1", turnSeq: 1 }),
    setFileProblem(problem) {
      current.fileProblem = problem ?? undefined;
      current.problem = problem === null ? null : `${current.file} was deleted or moved outside Mirador.`;
      changed();
    },
    setProblem(problem) {
      current.problem = problem;
      changed();
    },
    room: room.simulation,
    stop() {
      abort?.abort();
      room.stop();
      server.stop(true);
    },
  };
}

if (import.meta.main) {
  const fixtures = makeFixtureWorkspace({ git: true });
  const harness = startHarness(fixtures.folder, Number(process.env.PORT ?? 47821));
  harness.load("docs/arch.board.json");
  console.log(`Blueprint harness on ${harness.origin} (add ?theme=dark), its room tab on ${harness.origin}/room (?readOnly=1), workspace ${fixtures.folder}`);
  process.on("SIGINT", () => {
    harness.stop();
    fixtures.remove();
    process.exit(0);
  });
}
