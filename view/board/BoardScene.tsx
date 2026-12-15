import { memo } from "react";
import { paintOrder } from "../../core/geometry.ts";
import type { BoardDocument, BoardNode } from "../../core/model.ts";
import { EdgeLabel, EdgeView } from "./EdgeView.tsx";
import type { SceneLayout } from "./layout.ts";
import { NodeView } from "./NodeView.tsx";
import type { BoardDecorations, FileContentOf } from "./types.ts";

export interface BoardSceneProps {
  board: BoardDocument;
  layout: SceneLayout;
  selection: ReadonlySet<string>;
  decorations?: BoardDecorations;
  fileContentOf?: FileContentOf;
  dropTargetId?: string;
  connectTargetId?: string;
  /** The node or edge whose label is being edited in place. */
  editingId?: string;
}

/**
 * The board drawn in board coordinates, back to front: containers, then edges, then the other nodes, then the edges'
 * labels. Draws only; the canvas around it handles the pointer. Ghosts (nodes and edges no longer on the board) draw
 * faintly in their layers.
 */
function BoardSceneImpl({ board, layout, selection, decorations, fileContentOf, dropTargetId, connectTargetId, editingId }: BoardSceneProps) {
  const items = decorations?.items;
  const ghosts = decorations?.ghosts;
  const ordered = paintOrder(board);
  const containers = ordered.filter((node) => node.kind === "container");
  const others = ordered.filter((node) => node.kind !== "container");
  const drawNode = (node: BoardNode, ghost = false) => {
    const rect = ghost ? node : layout.rectOf(node.id) ?? node;
    return (
      <NodeView
        key={ghost ? `ghost:${node.id}` : node.id}
        node={node}
        x={rect.x}
        y={rect.y}
        width={rect.width}
        height={rect.height}
        selected={!ghost && selection.has(node.id)}
        decoration={items?.get(node.id)}
        ghost={ghost}
        content={node.kind === "file" ? fileContentOf?.(node.filePath) : undefined}
        dropTarget={node.id === dropTargetId}
        connectTarget={node.id === connectTargetId}
        editing={node.id === editingId}
      />
    );
  };
  return (
    <g className="bp-scene">
      <g className="bp-layer-containers">
        {ghosts?.nodes.filter((node) => node.kind === "container").map((node) => drawNode(node, true))}
        {containers.map((node) => drawNode(node))}
      </g>
      <g className="bp-layer-edges">
        {ghosts?.edges.map((edge) => {
          const geometry = layout.ghostEdges.get(edge.id);
          return geometry && <EdgeView key={`ghost:${edge.id}`} edge={edge} geometry={geometry} selected={false} decoration={items?.get(edge.id)} ghost />;
        })}
        {board.edges.map((edge) => {
          const geometry = layout.edges.get(edge.id);
          return geometry && <EdgeView key={edge.id} edge={edge} geometry={geometry} selected={selection.has(edge.id)} decoration={items?.get(edge.id)} />;
        })}
      </g>
      <g className="bp-layer-nodes">
        {ghosts?.nodes.filter((node) => node.kind !== "container").map((node) => drawNode(node, true))}
        {others.map((node) => drawNode(node))}
      </g>
      <g className="bp-layer-labels">
        {ghosts?.edges.map((edge) => {
          const geometry = layout.ghostEdges.get(edge.id);
          return geometry && <EdgeLabel key={`ghost:${edge.id}`} edge={edge} at={geometry.label} selected={false} ghost />;
        })}
        {board.edges.map((edge) => {
          const geometry = layout.edges.get(edge.id);
          return geometry && <EdgeLabel key={edge.id} edge={edge} at={geometry.label} selected={selection.has(edge.id)} hidden={edge.id === editingId} />;
        })}
      </g>
    </g>
  );
}

export const BoardScene = memo(BoardSceneImpl);
