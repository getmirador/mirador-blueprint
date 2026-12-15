import { descendantsOf } from "../core/geometry.ts";
import { takenIds, uniqueId } from "../core/ids.ts";
import { deleteOperation, groupingRect, movingRoots } from "../core/interaction.ts";
import { ARROWHEADS, BOX_SHAPES, ROUTINGS, type BoardDocument, type BoardEdge, type BoardNode } from "../core/model.ts";
import { kindWord } from "../core/words.ts";
import { ColorField, CommitInput, CommitTextarea, Field } from "./controls.tsx";

export interface InspectorProps {
  board: BoardDocument;
  selection: ReadonlySet<string>;
  readOnly: boolean;
  apply(operation: object): void;
  select(ids: string[]): void;
  pickFile(onPick: (path: string) => void): void;
}

const FILLS = ["#e7f5ff", "#ebfbee", "#fff9db", "#fff4e6", "#ffe3e3", "#f3f0ff"];
const STROKES = ["#1971c2", "#2f9e44", "#f08c00", "#e03131", "#7048e8", "#495057"];

const numberOrNull = (text: string) => (text.trim() === "" || !Number.isFinite(Number(text)) ? null : Number(text));
const tagsOf = (text: string) => text.split(/[,\s]+/).map((tag) => tag.replace(/^#/, "").trim()).filter(Boolean);

function NodeInspector({ node, board, readOnly, apply, select, pickFile }: { node: BoardNode } & Omit<InspectorProps, "selection">) {
  const update = (fields: object) => apply({ op: "update_node", id: node.id, ...fields });
  const style = (fields: object) => update({ style: fields });
  const inside = new Set(descendantsOf(board, node.id).map(({ id }) => id));
  const containers = board.nodes.filter((candidate) => candidate.kind === "container" && candidate.id !== node.id && !inside.has(candidate.id));
  return (
    <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0 }}>
      <h2>
        {kindWord(node)} <span className="id">{node.id}</span>
      </h2>
      <Field label="Label">
        <CommitInput aria-label="Label" value={node.label} onCommit={(label) => update({ label })} />
      </Field>
      <div className="bp-field">
        <span>Body</span>
        <CommitTextarea label="Body" value={node.body ?? ""} onCommit={(body) => update({ body: body.trim() === "" ? null : body })} />
      </div>
      {node.kind === "box" && (
        <Field label="Shape">
          <select aria-label="Shape" value={node.shape} onChange={(event) => update({ shape: event.target.value })}>
            {BOX_SHAPES.map((shape) => (
              <option key={shape} value={shape}>
                {shape}
              </option>
            ))}
          </select>
        </Field>
      )}
      {node.kind === "file" && (
        <section>
          <h3>File</h3>
          <div className="bp-field">
            <span>Path</span>
            <div className="row">
              <CommitInput aria-label="File path" value={node.filePath} onCommit={(filePath) => filePath.trim() !== "" && update({ filePath: filePath.trim() })} />
              <button type="button" className="bp-button" onClick={() => pickFile((filePath) => update({ filePath }))}>
                Pick…
              </button>
            </div>
          </div>
          <div className="bp-field">
            <span>Lines</span>
            <div className="row">
              <CommitInput aria-label="First line" inputMode="numeric" placeholder="from" value={node.lineStart?.toString() ?? ""} onCommit={(text) => update(numberOrNull(text) === null ? { lineStart: null, lineEnd: null } : { lineStart: numberOrNull(text) })} style={{ width: 60 }} />
              <CommitInput aria-label="Last line" inputMode="numeric" placeholder="to" value={node.lineEnd?.toString() ?? ""} onCommit={(text) => update({ lineEnd: numberOrNull(text) })} style={{ width: 60 }} />
            </div>
          </div>
          <Field label="Symbol">
            <CommitInput aria-label="Symbol" value={node.symbol ?? ""} onCommit={(symbol) => update({ symbol: symbol.trim() === "" ? null : symbol.trim() })} />
          </Field>
        </section>
      )}
      <Field label="Tags">
        <CommitInput aria-label="Tags" placeholder="edge, critical" value={(node.tags ?? []).join(", ")} onCommit={(text) => update({ tags: tagsOf(text).length > 0 ? tagsOf(text) : null })} />
      </Field>
      <section>
        <h3>Style</h3>
        <ColorField label="Fill" value={node.style?.fill} swatches={FILLS} onCommit={(fill) => style({ fill })} />
        <ColorField label="Stroke" value={node.style?.stroke} swatches={STROKES} onCommit={(stroke) => style({ stroke })} />
        <ColorField label="Text" value={node.style?.color} swatches={STROKES} onCommit={(color) => style({ color })} />
        <div className="bp-field">
          <span>Line</span>
          <div className="row">
            <label className="row">
              <input type="checkbox" aria-label="Dashed" checked={node.style?.dashed ?? false} onChange={(event) => style({ dashed: event.target.checked ? true : null })} /> dashed
            </label>
            <CommitInput aria-label="Font size" inputMode="numeric" placeholder="font" value={node.style?.fontSize?.toString() ?? ""} onCommit={(text) => style({ fontSize: numberOrNull(text) })} style={{ width: 56 }} />
          </div>
        </div>
      </section>
      <section>
        <h3>Place</h3>
        <div className="bp-field">
          <span>Position</span>
          <div className="row">
            <CommitInput aria-label="X" value={String(node.x)} onCommit={(text) => numberOrNull(text) !== null && apply({ op: "move_nodes", positions: [{ id: node.id, x: numberOrNull(text), y: node.y }] })} style={{ width: 64 }} />
            <CommitInput aria-label="Y" value={String(node.y)} onCommit={(text) => numberOrNull(text) !== null && apply({ op: "move_nodes", positions: [{ id: node.id, x: node.x, y: numberOrNull(text) }] })} style={{ width: 64 }} />
          </div>
        </div>
        <div className="bp-field">
          <span>Size</span>
          <div className="row">
            <CommitInput aria-label="Width" value={String(node.width)} onCommit={(text) => (numberOrNull(text) ?? 0) >= 1 && apply({ op: "resize_node", id: node.id, width: numberOrNull(text) })} style={{ width: 64 }} />
            <CommitInput aria-label="Height" value={String(node.height)} onCommit={(text) => (numberOrNull(text) ?? 0) >= 1 && apply({ op: "resize_node", id: node.id, height: numberOrNull(text) })} style={{ width: 64 }} />
          </div>
        </div>
        <Field label="Container">
          <select aria-label="Container" value={node.parentId ?? ""} onChange={(event) => apply({ op: "set_parent", ids: [node.id], parentId: event.target.value === "" ? null : event.target.value })}>
            <option value="">None (the board)</option>
            {containers.map((container) => (
              <option key={container.id} value={container.id}>
                {container.label || container.id}
              </option>
            ))}
          </select>
        </Field>
        <div className="bp-field">
          <span>Order</span>
          <div className="bp-row-buttons">
            {(["front", "forward", "backward", "back"] as const).map((to) => (
              <button key={to} type="button" className="bp-button" onClick={() => apply({ op: "reorder_node", id: node.id, to })}>
                {to === "front" ? "To front" : to === "back" ? "To back" : to === "forward" ? "Forward" : "Backward"}
              </button>
            ))}
          </div>
        </div>
      </section>
      <section className="bp-row-buttons">
        <button
          type="button"
          className="bp-button danger"
          onClick={() => {
            apply({ op: "delete_nodes", ids: [node.id] });
            select([]);
          }}
        >
          Delete
        </button>
      </section>
    </fieldset>
  );
}

function EdgeInspector({ edge, readOnly, apply, select }: { edge: BoardEdge } & Pick<InspectorProps, "readOnly" | "apply" | "select">) {
  const update = (fields: object) => apply({ op: "update_edge", id: edge.id, ...fields });
  const end = ({ nodeId, port }: BoardEdge["from"]) => (port ? `${nodeId}.${port}` : nodeId);
  return (
    <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0 }}>
      <h2>
        edge <span className="id">{edge.id}</span>
      </h2>
      <p className="bp-ends">
        {end(edge.from)} → {end(edge.to)}
      </p>
      <Field label="Label">
        <CommitInput aria-label="Label" value={edge.label ?? ""} onCommit={(label) => update({ label: label.trim() === "" ? null : label })} />
      </Field>
      <Field label="Routing">
        <select aria-label="Routing" value={edge.routing} onChange={(event) => update({ routing: event.target.value })}>
          {ROUTINGS.map((routing) => (
            <option key={routing} value={routing}>
              {routing}
            </option>
          ))}
        </select>
      </Field>
      {(["arrowStart", "arrowEnd"] as const).map((field) => (
        <Field key={field} label={field === "arrowStart" ? "Start" : "End"}>
          <select aria-label={field === "arrowStart" ? "Arrow at the start" : "Arrow at the end"} value={edge[field]} onChange={(event) => update({ [field]: event.target.value })}>
            {ARROWHEADS.map((head) => (
              <option key={head} value={head}>
                {head}
              </option>
            ))}
          </select>
        </Field>
      ))}
      <section>
        <h3>Style</h3>
        <ColorField label="Colour" value={edge.style?.color} swatches={STROKES} onCommit={(color) => update({ style: { color } })} />
        <div className="bp-field">
          <span>Line</span>
          <div className="row">
            <label className="row">
              <input type="checkbox" aria-label="Dashed" checked={edge.style?.dashed ?? false} onChange={(event) => update({ style: { dashed: event.target.checked ? true : null } })} /> dashed
            </label>
            <CommitInput aria-label="Line width" inputMode="numeric" placeholder="width" value={edge.style?.strokeWidth?.toString() ?? ""} onCommit={(text) => update({ style: { strokeWidth: numberOrNull(text) } })} style={{ width: 56 }} />
          </div>
        </div>
      </section>
      <section className="bp-row-buttons">
        {edge.waypoints && (
          <button type="button" className="bp-button" onClick={() => update({ waypoints: null })}>
            Clear bends
          </button>
        )}
        <button
          type="button"
          className="bp-button danger"
          onClick={() => {
            apply({ op: "delete_edges", ids: [edge.id] });
            select([]);
          }}
        >
          Delete
        </button>
      </section>
    </fieldset>
  );
}

/** Several things selected: group them, take them out of their containers, or delete them. */
function ManyInspector({ board, selection, readOnly, apply, select }: Omit<InspectorProps, "pickFile">) {
  const nodes = board.nodes.filter(({ id }) => selection.has(id));
  const edges = board.edges.filter(({ id }) => selection.has(id));
  const roots = movingRoots(board, selection);
  const parents = new Set(roots.map(({ parentId }) => parentId));
  const sharedParent = parents.size === 1 ? [...parents][0] : undefined;
  const group = () => {
    const area = groupingRect(roots, board.gridSize);
    if (!area) return;
    const id = uniqueId("group", takenIds(board));
    apply({
      op: "batch",
      ops: [
        { op: "add_node", id, kind: "container", label: "Group", ...area, ...(sharedParent ? { parentId: sharedParent } : {}) },
        { op: "set_parent", ids: roots.map((node) => node.id), parentId: id },
      ],
    });
    select([id]);
  };
  const inContainers = roots.filter((node) => node.parentId !== undefined);
  const takeOut = () => {
    const outer = sharedParent === undefined ? undefined : board.nodes.find(({ id }) => id === sharedParent)?.parentId;
    apply({ op: "set_parent", ids: inContainers.map(({ id }) => id), parentId: parents.size === 1 ? outer ?? null : null });
  };
  return (
    <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0 }}>
      <h2>
        {nodes.length > 0 && `${nodes.length} ${nodes.length === 1 ? "node" : "nodes"}`}
        {nodes.length > 0 && edges.length > 0 && " and "}
        {edges.length > 0 && `${edges.length} ${edges.length === 1 ? "edge" : "edges"}`}
      </h2>
      <div className="bp-row-buttons">
        {roots.length > 0 && (
          <button type="button" className="bp-button" onClick={group}>
            Group into container
          </button>
        )}
        {inContainers.length > 0 && (
          <button type="button" className="bp-button" onClick={takeOut}>
            Take out of container
          </button>
        )}
        <button
          type="button"
          className="bp-button danger"
          onClick={() => {
            const operation = deleteOperation(board, selection);
            if (operation) apply(operation);
            select([]);
          }}
        >
          Delete
        </button>
      </div>
    </fieldset>
  );
}

/** The panel beside the canvas that edits what is selected. */
export function Inspector(props: InspectorProps) {
  const { board, selection } = props;
  const nodes = board.nodes.filter(({ id }) => selection.has(id));
  const edges = board.edges.filter(({ id }) => selection.has(id));
  let content;
  if (nodes.length === 1 && edges.length === 0) content = <NodeInspector key={nodes[0]!.id} node={nodes[0]!} {...props} />;
  else if (edges.length === 1 && nodes.length === 0) content = <EdgeInspector key={edges[0]!.id} edge={edges[0]!} {...props} />;
  else content = <ManyInspector {...props} />;
  return (
    <aside className="bp-inspector" aria-label="Inspector">
      {content}
    </aside>
  );
}
