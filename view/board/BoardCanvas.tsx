import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { boundsOf, centerOf, sideMidpoint, type Rect, type Side } from "../../core/geometry.ts";
import { takenIds } from "../../core/ids.ts";
import {
  addEdgeOperation,
  addNodeOperation,
  deleteOperation,
  dropTarget,
  handlePoint,
  HANDLES,
  marqueeSelection,
  moveOperation,
  nudgeOperation,
  movedPositions,
  nodeAtPoint,
  rectBetween,
  reparentOperations,
  resizedRect,
  resizeOperation,
  snap,
  snappedDelta,
  type Handle,
} from "../../core/interaction.ts";
import { DEFAULT_SIZES, type BoardDocument, type BoardEdge, type BoardNode, type BoxShape, type Point, type Viewport } from "../../core/model.ts";
import { fitViewport, steppedZoom, toBoard, toScreen, visibleRect, wheelZoomFactor, zoomAround } from "../../core/viewport.ts";
import { BoardScene } from "./BoardScene.tsx";
import { layoutScene, type Preview } from "./layout.ts";
import type { BoardDecorations, FileContentOf, FilePlacement, Tool } from "./types.ts";

export interface BoardCanvasProps {
  board: BoardDocument;
  /** Shows the board without changing it: no tools, handles or edits; panning, zooming and selecting still work. */
  readOnly?: boolean;
  selection: ReadonlySet<string>;
  onSelectionChange?(ids: string[]): void;
  /** Applies an operation; the canvas never changes the board itself, it waits for the board to come back changed. */
  onCommit?(operation: object): void;
  /** Where the view starts; without one it fits the board. */
  initialViewport?: Viewport | null;
  /** Called as the user pans and zooms (not for the first fit). */
  onViewportChange?(viewport: Viewport): void;
  decorations?: BoardDecorations;
  fileContentOf?: FileContentOf;
  tool?: Tool;
  boxShape?: BoxShape;
  onToolChange?(tool: Tool): void;
  /** A file card is being made: the host has the user pick its file, then commits the add_node. */
  onRequestFile?(placement: FilePlacement): void;
  /** On every pointer down and key press on the canvas. */
  onInteraction?(): void;
}

type Gesture =
  | { kind: "pan"; startClient: Point; startView: Viewport }
  | { kind: "marquee"; start: Point; base: string[]; moved: boolean }
  | { kind: "move"; ids: string[]; lead: BoardNode; start: Point; moved: boolean; selectOnClick?: string }
  | { kind: "resize"; node: BoardNode; handle: Handle; start: Point }
  | { kind: "connect"; from: string; start: Point; moved: boolean }
  | { kind: "create"; tool: Tool; start: Point; moved: boolean }
  | { kind: "waypoint"; edge: BoardEdge; index: number; insert: boolean; start: Point; moved: boolean };

interface Overlay {
  marquee?: Rect;
  marqueeHits?: string[];
  connect?: { from: Point; to: Point; target?: string };
  creating?: Rect;
  dropTarget?: string;
}

interface Editing {
  id: string;
  target: "node" | "edge";
  text: string;
}

const DRAG_THRESHOLD = 3;
const HELD_PREVIEW_MS = 1500;
const CREATION_TOOLS: Tool[] = ["box", "container", "sticky", "file", "text"];
const SIDES: Side[] = ["top", "right", "bottom", "left"];

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement);

const unique = (ids: string[]) => [...new Set(ids)];

/**
 * The interactive board: pans and zooms, selects, and turns drags into operations. Board data and callbacks only, no
 * Mirador: the app view, a read-only room and a comparison with a git ref can all draw with it.
 */
export function BoardCanvas(props: BoardCanvasProps) {
  const { board, readOnly = false, selection, decorations, fileContentOf, tool = "select" } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [view, setViewState] = useState<Viewport | null>(null);
  const [preview, setPreview] = useState<Preview>({});
  const [overlay, setOverlay] = useState<Overlay>({});
  const [editing, setEditing] = useState<Editing | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [panning, setPanning] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const heldPreview = useRef<{ board: BoardDocument; timer: ReturnType<typeof setTimeout> } | null>(null);
  const pendingEdit = useRef<string | null>(null);
  const latest = useRef({ props, view, size, preview });
  latest.current = { props, view, size, preview };

  const editable = !readOnly && props.onCommit !== undefined;

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      setSize((previous) => (previous && previous.width === width && previous.height === height ? previous : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (view !== null || !size || size.width === 0) return;
    setViewState(props.initialViewport ?? fitViewport(boundsOf(board.nodes), size));
  }, [size, view, props.initialViewport, board.nodes]);

  const setView = useCallback((next: Viewport) => {
    setViewState(next);
    latest.current.props.onViewportChange?.(next);
  }, []);

  // A preview kept after its operation was sent goes once the board comes back, or after a while if it never does.
  useEffect(() => {
    const held = heldPreview.current;
    if (held && held.board !== board) {
      clearTimeout(held.timer);
      heldPreview.current = null;
      setPreview({});
    }
    const id = pendingEdit.current;
    const made = id === null ? undefined : board.nodes.find((node) => node.id === id);
    if (made) {
      pendingEdit.current = null;
      setEditing({ id: made.id, target: "node", text: made.label });
    }
  }, [board]);

  const commit = useCallback((operation: object | null, keepPreview = false) => {
    if (!operation) {
      setPreview({});
      return;
    }
    const { board: current } = latest.current.props;
    if (keepPreview) {
      if (heldPreview.current) clearTimeout(heldPreview.current.timer);
      heldPreview.current = {
        board: current,
        timer: setTimeout(() => {
          heldPreview.current = null;
          setPreview({});
        }, HELD_PREVIEW_MS),
      };
    } else setPreview({});
    latest.current.props.onCommit?.(operation);
  }, []);

  const select = useCallback((ids: string[]) => latest.current.props.onSelectionChange?.(unique(ids)), []);

  const layout = useMemo(() => layoutScene(board, preview, decorations), [board, preview, decorations]);

  const localPoint = (clientX: number, clientY: number): Point => {
    const bounds = containerRef.current!.getBoundingClientRect();
    return { x: clientX - bounds.left, y: clientY - bounds.top };
  };

  const fit = useCallback(() => {
    const { size: current, props: currentProps } = latest.current;
    if (current) setView(fitViewport(boundsOf(currentProps.board.nodes), current));
  }, [setView]);

  const zoomCentred = useCallback(
    (zoom: number) => {
      const { size: current, view: currentView } = latest.current;
      if (current && currentView) setView(zoomAround(currentView, { x: current.width / 2, y: current.height / 2 }, zoom));
    },
    [setView],
  );

  // --- Editing labels in place ---------------------------------------------------------------------------------------

  const startEditing = useCallback(
    (id: string) => {
      if (!editable) return;
      const { board: current } = latest.current.props;
      const node = current.nodes.find((candidate) => candidate.id === id);
      if (node) return setEditing({ id, target: "node", text: node.label });
      const edge = current.edges.find((candidate) => candidate.id === id);
      if (edge) setEditing({ id, target: "edge", text: edge.label ?? "" });
    },
    [editable],
  );

  const editingNow = useRef<Editing | null>(null);
  editingNow.current = editing;

  /** Ends editing once (Enter and the blur that follows both end it), applying the label when it changed and `save` says so. */
  const finishEditing = useCallback((save: boolean) => {
    const current = editingNow.current;
    if (!current) return;
    editingNow.current = null;
    setEditing(null);
    containerRef.current?.focus({ preventScroll: true });
    if (!save) return;
    const { board: shown, onCommit } = latest.current.props;
    if (current.target === "node") {
      const node = shown.nodes.find(({ id }) => id === current.id);
      if (node && node.label !== current.text) onCommit?.({ op: "update_node", id: current.id, label: current.text });
    } else {
      const edge = shown.edges.find(({ id }) => id === current.id);
      const label = current.text.trim() === "" ? null : current.text;
      if (edge && (edge.label ?? null) !== label) onCommit?.({ op: "update_edge", id: current.id, label });
    }
  }, []);

  // --- Pointer gestures ------------------------------------------------------------------------------------------------

  const onWindowMove = useCallback((event: PointerEvent) => {
    const current = gesture.current;
    const { view: currentView, props: currentProps } = latest.current;
    if (!current || !currentView) return;
    const shown = currentProps.board;
    const screen = localPoint(event.clientX, event.clientY);
    const point = toBoard(currentView, screen);
    const far = (start: Point) => Math.hypot((point.x - start.x) * currentView.zoom, (point.y - start.y) * currentView.zoom) >= DRAG_THRESHOLD;
    switch (current.kind) {
      case "pan":
        setView({ ...current.startView, x: current.startView.x - (event.clientX - current.startClient.x) / current.startView.zoom, y: current.startView.y - (event.clientY - current.startClient.y) / current.startView.zoom });
        return;
      case "marquee": {
        if (!current.moved && !far(current.start)) return;
        current.moved = true;
        const area = rectBetween(current.start, point);
        setOverlay({ marquee: area, marqueeHits: unique([...current.base, ...marqueeSelection(shown, area)]) });
        return;
      }
      case "move": {
        if (!current.moved && !far(current.start)) return;
        current.moved = true;
        const raw = { x: point.x - current.start.x, y: point.y - current.start.y };
        const delta = event.altKey ? raw : snappedDelta(shown, current.lead, raw.x, raw.y);
        const nodes = new Map(shown.nodes.map((node) => [node.id, node]));
        const rects = new Map([...movedPositions(shown, current.ids, delta)].map(([id, at]) => [id, { ...at, width: nodes.get(id)!.width, height: nodes.get(id)!.height }]));
        setPreview({ rects });
        setOverlay({ dropTarget: dropTarget(shown, current.ids, point) });
        return;
      }
      case "resize": {
        const rect = resizedRect(current.node, current.handle, point.x - current.start.x, point.y - current.start.y, shown.gridSize, shown.snapToGrid && !event.altKey);
        setPreview({ rects: new Map([[current.node.id, rect]]) });
        return;
      }
      case "connect": {
        const from = shown.nodes.find(({ id }) => id === current.from);
        if (!from || (!current.moved && !far(current.start))) return;
        current.moved = true;
        const target = nodeAtPoint(shown, point, current.from);
        setOverlay({ connect: { from: centerOf(from), to: point, target: target?.id } });
        return;
      }
      case "create":
        if (!current.moved && !far(current.start)) return;
        current.moved = true;
        setOverlay({ creating: rectBetween(current.start, point) });
        return;
      case "waypoint": {
        if (!current.moved && !far(current.start)) return;
        current.moved = true;
        const bend = { x: snap(point.x, shown.gridSize, shown.snapToGrid && !event.altKey), y: snap(point.y, shown.gridSize, shown.snapToGrid && !event.altKey) };
        const waypoints = [...(current.edge.waypoints ?? [])];
        if (current.insert) waypoints.splice(current.index, 0, bend);
        else waypoints[current.index] = bend;
        setPreview({ waypoints: new Map([[current.edge.id, waypoints]]) });
        return;
      }
    }
  }, [setView]);

  const endGesture = useCallback(() => {
    gesture.current = null;
    setPanning(false);
    setOverlay({});
    window.removeEventListener("pointermove", onWindowMove);
    window.removeEventListener("pointerup", onWindowUp);
    window.removeEventListener("pointercancel", onCancel);
  }, [onWindowMove]);

  const onCancel = useCallback(() => {
    endGesture();
    setPreview({});
  }, [endGesture]);

  const onWindowUp = useCallback(
    (event: PointerEvent) => {
      const current = gesture.current;
      const { view: currentView, props: currentProps, preview: currentPreview } = latest.current;
      endGesture();
      if (!current || !currentView) return;
      const shown = currentProps.board;
      const point = toBoard(currentView, localPoint(event.clientX, event.clientY));
      switch (current.kind) {
        case "marquee":
          if (current.moved) select([...current.base, ...marqueeSelection(shown, rectBetween(current.start, point))]);
          return;
        case "move": {
          if (!current.moved) {
            if (current.selectOnClick) select([current.selectOnClick]);
            return;
          }
          const lead = currentPreview.rects?.get(current.lead.id);
          const delta = lead ? { x: lead.x - current.lead.x, y: lead.y - current.lead.y } : { x: 0, y: 0 };
          const move = moveOperation(shown, current.ids, delta);
          const reparent = reparentOperations(shown, current.ids, dropTarget(shown, current.ids, point));
          const operations = [...(move ? [move] : []), ...reparent];
          commit(operations.length === 0 ? null : operations.length === 1 ? operations[0]! : { op: "batch", ops: operations }, true);
          return;
        }
        case "resize": {
          const rect = currentPreview.rects?.get(current.node.id);
          commit(rect ? resizeOperation(current.node, rect) : null, true);
          return;
        }
        case "connect": {
          const target = current.moved ? nodeAtPoint(shown, point, current.from) : undefined;
          if (!target) return;
          const operation = addEdgeOperation(current.from, target.id, takenIds(shown));
          commit(operation);
          select([operation.id]);
          return;
        }
        case "create": {
          const area = current.moved ? rectBetween(current.start, point) : undefined;
          const center = area ? centerOf(area) : current.start;
          const parentId = dropTarget(shown, [], center);
          currentProps.onToolChange?.("select");
          if (current.tool === "file") {
            currentProps.onRequestFile?.({ at: current.start, area, parentId });
            return;
          }
          const kind = current.tool as BoardNode["kind"];
          const operation = addNodeOperation(shown, { kind, shape: currentProps.boxShape, area }, current.start, DEFAULT_SIZES[kind], takenIds(shown));
          commit(parentId === undefined ? operation : { ...operation, parentId });
          pendingEdit.current = operation.id;
          select([operation.id]);
          return;
        }
        case "waypoint": {
          const waypoints = currentPreview.waypoints?.get(current.edge.id);
          commit(current.moved && waypoints ? { op: "update_edge", id: current.edge.id, waypoints } : null, true);
          return;
        }
      }
    },
    [endGesture, commit, select],
  );

  const begin = (next: Gesture) => {
    gesture.current = next;
    window.addEventListener("pointermove", onWindowMove);
    window.addEventListener("pointerup", onWindowUp);
    window.addEventListener("pointercancel", onCancel);
  };

  useEffect(() => () => onCancel(), [onCancel]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!view || gesture.current) return;
    if ((event.target as Element).closest(".bp-zoom, .bp-inline-editor")) return;
    props.onInteraction?.();
    if (editing) finishEditing(true);
    containerRef.current?.focus({ preventScroll: true });
    const point = toBoard(view, localPoint(event.clientX, event.clientY));
    if (event.button === 1 || (event.button === 0 && (spaceHeld || tool === "hand"))) {
      event.preventDefault();
      setPanning(true);
      return begin({ kind: "pan", startClient: { x: event.clientX, y: event.clientY }, startView: view });
    }
    if (event.button !== 0) return;
    event.preventDefault();
    const target = event.target as Element;
    const nodeId = target.closest("[data-node-id]")?.getAttribute("data-node-id") ?? undefined;
    const edgeId = target.closest("[data-edge-id]")?.getAttribute("data-edge-id") ?? undefined;
    if (editable) {
      const handle = target.closest("[data-handle]");
      const resized = handle && board.nodes.find(({ id }) => id === handle.getAttribute("data-node"));
      if (handle && resized) return begin({ kind: "resize", node: resized, handle: handle.getAttribute("data-handle") as Handle, start: point });
      const connectFrom = target.closest("[data-connect-from]")?.getAttribute("data-connect-from");
      if (connectFrom) return begin({ kind: "connect", from: connectFrom, start: point, moved: false });
      const bend = target.closest("[data-waypoint]");
      const bent = bend && board.edges.find(({ id }) => id === bend.getAttribute("data-edge"));
      if (bend && bent) return begin({ kind: "waypoint", edge: bent, index: Number(bend.getAttribute("data-waypoint")), insert: bend.hasAttribute("data-insert"), start: point, moved: false });
      if (tool === "connect") {
        const from = nodeId ?? nodeAtPoint(board, point)?.id;
        if (from) begin({ kind: "connect", from, start: point, moved: false });
        return;
      }
      if (CREATION_TOOLS.includes(tool)) return begin({ kind: "create", tool, start: point, moved: false });
    }
    if (nodeId) {
      const selectedNodes = (ids: Iterable<string>) => [...ids].filter((id) => board.nodes.some((node) => node.id === id));
      let ids: string[];
      let selectOnClick: string | undefined;
      if (event.shiftKey) {
        const toggled = selection.has(nodeId) ? [...selection].filter((id) => id !== nodeId) : [...selection, nodeId];
        select(toggled);
        if (!toggled.includes(nodeId)) return;
        ids = selectedNodes(toggled);
      } else if (selection.has(nodeId)) {
        ids = selectedNodes(selection);
        if (selection.size > 1) selectOnClick = nodeId;
      } else {
        select([nodeId]);
        ids = [nodeId];
      }
      const lead = board.nodes.find(({ id }) => id === nodeId)!;
      if (editable) begin({ kind: "move", ids, lead, start: point, moved: false, selectOnClick });
      else if (selectOnClick) select([selectOnClick]);
      return;
    }
    if (edgeId) {
      select(event.shiftKey ? (selection.has(edgeId) ? [...selection].filter((id) => id !== edgeId) : [...selection, edgeId]) : [edgeId]);
      return;
    }
    const base = event.shiftKey ? [...selection] : [];
    if (!event.shiftKey && selection.size > 0) select([]);
    begin({ kind: "marquee", start: point, base, moved: false });
  };

  const onHover = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (gesture.current || !view || !editable) return;
    const target = event.target as Element;
    const over = target.closest("[data-node-id]")?.getAttribute("data-node-id") ?? target.closest("[data-connect-from]")?.getAttribute("data-connect-from") ?? null;
    if (over !== null) {
      if (over !== hovered) setHovered(over);
      return;
    }
    if (hovered === null) return;
    const node = board.nodes.find(({ id }) => id === hovered);
    const point = toBoard(view, localPoint(event.clientX, event.clientY));
    const reach = 28 / view.zoom;
    const near = node && point.x >= node.x - reach && point.x <= node.x + node.width + reach && point.y >= node.y - reach && point.y <= node.y + node.height + reach;
    if (!near) setHovered(null);
  };

  const onDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!editable) return;
    const target = event.target as Element;
    if (target.closest(".bp-zoom, .bp-inline-editor")) return;
    const bend = target.closest("[data-waypoint]:not([data-insert])");
    const bent = bend && board.edges.find(({ id }) => id === bend.getAttribute("data-edge"));
    if (bend && bent) {
      const kept = (bent.waypoints ?? []).filter((_, index) => index !== Number(bend.getAttribute("data-waypoint")));
      commit({ op: "update_edge", id: bent.id, waypoints: kept.length > 0 ? kept : null });
      return;
    }
    const id = target.closest("[data-node-id]")?.getAttribute("data-node-id") ?? target.closest("[data-edge-id]")?.getAttribute("data-edge-id") ?? target.closest("[data-edge]")?.getAttribute("data-edge");
    if (id) {
      select([id]);
      startEditing(id);
    }
  };

  // --- Wheel and pinch ---------------------------------------------------------------------------------------------------

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      const current = latest.current.view;
      if (!current || (event.target as Element).closest?.(".bp-inline-editor")) return;
      event.preventDefault();
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      const screen = localPoint(event.clientX, event.clientY);
      if (event.ctrlKey || event.metaKey) {
        setView(zoomAround(current, screen, current.zoom * wheelZoomFactor(event.deltaY * scale)));
        return;
      }
      let dx = event.deltaX * scale;
      let dy = event.deltaY * scale;
      if (event.shiftKey && dx === 0) [dx, dy] = [dy, 0];
      setView({ ...current, x: current.x + dx / current.zoom, y: current.y + dy / current.zoom });
    };
    let pinchStart: Viewport | null = null;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      pinchStart = latest.current.view;
    };
    const onGestureChange = (event: Event) => {
      const pinch = event as Event & { scale: number; clientX: number; clientY: number };
      event.preventDefault();
      if (pinchStart) setView(zoomAround(latest.current.view ?? pinchStart, localPoint(pinch.clientX, pinch.clientY), pinchStart.zoom * pinch.scale));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    element.addEventListener("gesturestart", onGestureStart);
    element.addEventListener("gesturechange", onGestureChange);
    return () => {
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("gesturestart", onGestureStart);
      element.removeEventListener("gesturechange", onGestureChange);
    };
  }, [setView]);

  // --- Keys --------------------------------------------------------------------------------------------------------------

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return;
      const { props: currentProps } = latest.current;
      const shown = currentProps.board;
      const chosen = currentProps.selection;
      const command = event.metaKey || event.ctrlKey;
      if (event.key === " " && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        if (!event.repeat) setSpaceHeld(true);
        return;
      }
      currentProps.onInteraction?.();
      if (event.key === "Escape") {
        if (gesture.current) onCancel();
        else if ((currentProps.tool ?? "select") !== "select") currentProps.onToolChange?.("select");
        else if (chosen.size > 0) select([]);
        return;
      }
      if (command && event.key.toLowerCase() === "a") {
        event.preventDefault();
        select([...shown.nodes.map(({ id }) => id), ...shown.edges.map(({ id }) => id)]);
        return;
      }
      if (command || event.altKey) return;
      if (event.key === "=" || event.key === "+") return zoomCentred(steppedZoom(latest.current.view?.zoom ?? 1, 1));
      if (event.key === "-" || event.key === "_") return zoomCentred(steppedZoom(latest.current.view?.zoom ?? 1, -1));
      if (event.key === "0") return zoomCentred(1);
      if (event.key === "!" || (event.shiftKey && event.code === "Digit1")) return fit();
      if (!editable || chosen.size === 0) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        commit(deleteOperation(shown, chosen));
        select([]);
        return;
      }
      if (event.key === "Enter" && chosen.size === 1) {
        event.preventDefault();
        startEditing([...chosen][0]!);
        return;
      }
      const arrows: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
      const arrow = arrows[event.key];
      if (arrow) {
        event.preventDefault();
        const step = event.shiftKey || !shown.snapToGrid ? 1 : shown.gridSize ?? 10;
        commit(nudgeOperation(shown, chosen, { x: arrow.x * step, y: arrow.y * step }));
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === " ") setSpaceHeld(false);
    };
    const onBlur = () => setSpaceHeld(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [editable, commit, select, startEditing, fit, zoomCentred, onCancel]);

  // --- Drawing -----------------------------------------------------------------------------------------------------------

  const shownSelection = useMemo(() => (overlay.marqueeHits ? new Set(overlay.marqueeHits) : selection), [overlay.marqueeHits, selection]);
  const cursor = panning ? "grabbing" : spaceHeld || tool === "hand" ? "grab" : editable && (CREATION_TOOLS.includes(tool) || tool === "connect") ? "crosshair" : undefined;

  const overlays = view && (
    <Overlays
      board={board}
      layout={layout}
      selection={selection}
      zoom={view.zoom}
      editable={editable && !gesture.current}
      hovered={tool === "select" || tool === "connect" ? hovered : null}
      overlay={overlay}
    />
  );

  return (
    <div
      ref={containerRef}
      className="bp-canvas"
      tabIndex={0}
      data-cursor={cursor}
      data-read-only={readOnly || undefined}
      data-zoom={view?.zoom}
      onPointerDown={onPointerDown}
      onPointerMove={onHover}
      onDoubleClick={onDoubleClick}
      onContextMenu={(event) => event.preventDefault()}
    >
      {view && size && (
        <svg className="bp-svg" role="img" aria-label={`Board ${board.title}`}>
          <Grid board={board} view={view} size={size} />
          <g className="bp-world" transform={`matrix(${view.zoom} 0 0 ${view.zoom} ${-view.x * view.zoom} ${-view.y * view.zoom})`}>
            <BoardScene
              board={board}
              layout={layout}
              selection={shownSelection}
              decorations={decorations}
              fileContentOf={fileContentOf}
              dropTargetId={overlay.dropTarget}
              connectTargetId={overlay.connect?.target}
              editingId={editing?.id}
            />
            {overlays}
          </g>
        </svg>
      )}
      {board.nodes.length === 0 && <div className="bp-empty">{editable ? "An empty board. Pick a shape in the toolbar and click here, or ask the agent to draw." : "An empty board."}</div>}
      {editing && view && <InlineEditor editing={editing} board={board} layout={layout} view={view} onChange={(text) => setEditing({ ...editing, text })} onDone={finishEditing} />}
      {view && (
        <div className="bp-zoom" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoomCentred(steppedZoom(view.zoom, -1))}>
            −
          </button>
          <button type="button" className="percent" aria-label="Zoom to 100%" title="Zoom to 100% (0)" onClick={() => zoomCentred(1)}>
            {Math.round(view.zoom * 100)}%
          </button>
          <button type="button" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoomCentred(steppedZoom(view.zoom, 1))}>
            +
          </button>
          <button type="button" aria-label="Fit" title="Fit the board (Shift+1)" onClick={fit}>
            Fit
          </button>
        </div>
      )}
      {editable && <div className="bp-hint">Drag to select · Space-drag or scroll to pan · ⌘/Ctrl-scroll to zoom · double-click to rename</div>}
    </div>
  );
}

/** Dots on the board's grid, thinned out when zoomed out so they never crowd. */
function Grid({ board, view, size }: { board: BoardDocument; view: Viewport; size: { width: number; height: number } }) {
  const id = `bp-grid-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  if (!board.gridSize) return null;
  let step = board.gridSize;
  while (step * view.zoom < 12) step *= 5;
  const area = visibleRect(view, size);
  const origin = toScreen(view, { x: Math.floor(area.x / step) * step, y: Math.floor(area.y / step) * step });
  const spacing = step * view.zoom;
  return (
    <>
      <defs>
        <pattern id={id} x={origin.x} y={origin.y} width={spacing} height={spacing} patternUnits="userSpaceOnUse">
          <circle className="bp-grid-dot" cx={0.75} cy={0.75} r={0.85} />
        </pattern>
      </defs>
      <rect className="bp-grid" x={0} y={0} width={size.width} height={size.height} fill={`url(#${id})`} pointerEvents="none" />
    </>
  );
}

interface OverlaysProps {
  board: BoardDocument;
  layout: ReturnType<typeof layoutScene>;
  selection: ReadonlySet<string>;
  zoom: number;
  editable: boolean;
  hovered: string | null;
  overlay: Overlay;
}

/** What sits over the board: selection outlines, resize and connection handles, bends, the marquee and the arrow being drawn. */
function Overlays({ board, layout, selection, zoom, editable, hovered, overlay }: OverlaysProps) {
  const px = (pixels: number) => pixels / zoom;
  const selectedNodes = board.nodes.filter(({ id }) => selection.has(id));
  const selectedEdges = board.edges.filter(({ id }) => selection.has(id));
  const single = selectedNodes.length === 1 && selectedEdges.length === 0 ? selectedNodes[0] : undefined;
  const singleEdge = selectedEdges.length === 1 && selectedNodes.length === 0 ? selectedEdges[0] : undefined;
  const connectable = editable ? (hovered ?? single?.id) : undefined;
  const connectNode = connectable === undefined ? undefined : board.nodes.find(({ id }) => id === connectable);
  return (
    <g className="bp-overlays">
      {selectedNodes.map((node) => {
        const rect = layout.rectOf(node.id) ?? node;
        return <rect key={node.id} className="bp-selection" data-selected={node.id} x={rect.x - px(3)} y={rect.y - px(3)} width={rect.width + px(6)} height={rect.height + px(6)} rx={px(4)} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />;
      })}
      {connectNode &&
        SIDES.map((side) => {
          const rect = layout.rectOf(connectNode.id) ?? connectNode;
          const at = sideMidpoint(rect, side);
          const out = px(single?.id === connectNode.id ? 20 : 12);
          const offset = { top: { x: 0, y: -out }, right: { x: out, y: 0 }, bottom: { x: 0, y: out }, left: { x: -out, y: 0 } }[side];
          return <circle key={side} className="bp-connect-handle" data-connect-from={connectNode.id} data-side={side} cx={at.x + offset.x} cy={at.y + offset.y} r={px(5)} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />;
        })}
      {editable &&
        single &&
        HANDLES.map((handle) => {
          const at = handlePoint(layout.rectOf(single.id) ?? single, handle);
          return <rect key={handle} className={`bp-handle ${handle}`} data-handle={handle} data-node={single.id} x={at.x - px(4)} y={at.y - px(4)} width={px(8)} height={px(8)} rx={px(1.5)} strokeWidth={1.25} vectorEffect="non-scaling-stroke" />;
        })}
      {editable && singleEdge && <Bends edge={singleEdge} layout={layout} px={px} />}
      {overlay.marquee && <rect className="bp-marquee" x={overlay.marquee.x} y={overlay.marquee.y} width={overlay.marquee.width} height={overlay.marquee.height} strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      {overlay.creating && <rect className="bp-marquee" x={overlay.creating.x} y={overlay.creating.y} width={overlay.creating.width} height={overlay.creating.height} strokeWidth={1} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
      {overlay.connect && <line className="bp-connect-line" x1={overlay.connect.from.x} y1={overlay.connect.from.y} x2={overlay.connect.to.x} y2={overlay.connect.to.y} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
    </g>
  );
}

/** A selected edge's bends, to drag (double-click one to remove it), and handles halfway between them that add one. */
function Bends({ edge, layout, px }: { edge: BoardEdge; layout: ReturnType<typeof layoutScene>; px: (pixels: number) => number }) {
  const geometry = layout.edges.get(edge.id);
  if (!geometry) return null;
  const start = geometry.points[0]!;
  const end = geometry.points.at(-1)!;
  const bends = edge.waypoints ? geometry.points.slice(1, -1) : [];
  const stops = [start, ...bends, end];
  return (
    <g className="bp-bends">
      {stops.slice(1).map((stop, index) => {
        const before = stops[index]!;
        const halfway = { x: (before.x + stop.x) / 2, y: (before.y + stop.y) / 2 };
        const onLabel = edge.label !== undefined && Math.hypot(halfway.x - geometry.label.x, halfway.y - geometry.label.y) < px(24);
        const at = onLabel ? { x: before.x + (stop.x - before.x) * 0.25, y: before.y + (stop.y - before.y) * 0.25 } : halfway;
        return <circle key={`insert-${index}`} className="bp-waypoint insert" data-waypoint={index} data-insert="" data-edge={edge.id} cx={at.x} cy={at.y} r={px(4)} strokeWidth={1.25} vectorEffect="non-scaling-stroke" />;
      })}
      {bends.map((bend, index) => (
        <circle key={`bend-${index}`} className="bp-waypoint" data-waypoint={index} data-edge={edge.id} cx={bend.x} cy={bend.y} r={px(5)} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      ))}
    </g>
  );
}

interface InlineEditorProps {
  editing: Editing;
  board: BoardDocument;
  layout: ReturnType<typeof layoutScene>;
  view: Viewport;
  onChange(text: string): void;
  onDone(save: boolean): void;
}

/** A text box over the node's label or the edge's label pill: Enter saves, Shift+Enter breaks the line, Escape cancels. */
function InlineEditor({ editing, board, layout, view, onChange, onDone }: InlineEditorProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, [editing.id]);
  let box: { left: number; top: number; width: number; height: number; fontSize: number; align: "center" | "left" };
  const node = board.nodes.find(({ id }) => id === editing.id);
  if (node) {
    const rect = layout.rectOf(node.id) ?? node;
    const at = toScreen(view, rect);
    const fontSize = Math.max(11, (node.style?.fontSize ?? (node.kind === "text" ? 16 : 14)) * view.zoom);
    const header = node.kind === "container" || node.kind === "file";
    const height = header ? Math.max(30, 32 * view.zoom) : Math.max(30, Math.min(rect.height * view.zoom, fontSize * 5));
    const top = header ? at.y : at.y + (rect.height * view.zoom - height) / 2;
    box = { left: at.x, top: node.kind === "sticky" || node.kind === "text" ? at.y : top, width: Math.max(120, rect.width * view.zoom), height, fontSize, align: node.kind === "box" ? "center" : "left" };
  } else {
    const geometry = layout.edges.get(editing.id);
    const at = geometry ? toScreen(view, geometry.label) : { x: 0, y: 0 };
    box = { left: at.x - 100, top: at.y - 16, width: 200, height: 32, fontSize: 12, align: "center" };
  }
  return (
    <textarea
      ref={ref}
      className="bp-inline-editor"
      aria-label={node ? `Label of ${editing.id}` : `Label of edge ${editing.id}`}
      value={editing.text}
      spellCheck={false}
      style={{ left: box.left, top: box.top, width: box.width, height: box.height, fontSize: box.fontSize, textAlign: box.align }}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
        event.stopPropagation();
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          onDone(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          onDone(false);
        }
      }}
      onBlur={() => onDone(true)}
    />
  );
}
