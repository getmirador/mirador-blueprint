import { memo, type CSSProperties } from "react";
import { edgeGeometry, type ArrowheadShape, type EdgeGeometry, type Rect } from "../../core/geometry.ts";
import type { BoardEdge, Point } from "../../core/model.ts";
import { truncated } from "../../core/text.ts";
import { measureFor } from "./measure.ts";
import type { Decoration } from "./types.ts";

export const DEFAULT_EDGE_WIDTH = 1.75;
const LABEL_SIZE = 12;
const LABEL_MAX_WIDTH = 220;

export const arrowSizeOf = (edge: BoardEdge) => 8 + (edge.style?.strokeWidth ?? DEFAULT_EDGE_WIDTH) * 1.6;

/** The edge as the canvas draws it, its waypoints replaced while they are dragged. */
export function geometryOf(edge: BoardEdge, from: Rect, to: Rect, waypoints?: Point[]): EdgeGeometry {
  const shown = waypoints === undefined ? edge : { ...edge, waypoints: waypoints.length > 0 ? waypoints : undefined };
  return edgeGeometry(shown, from, to, arrowSizeOf(edge));
}

function Head({ shape }: { shape: ArrowheadShape | null }) {
  if (!shape) return null;
  if (shape.kind === "circle") return <circle className="head" cx={shape.center.x} cy={shape.center.y} r={shape.radius} />;
  return <polygon className="head" points={shape.points.map(({ x, y }) => `${x},${y}`).join(" ")} />;
}

export interface EdgeViewProps {
  edge: BoardEdge;
  geometry: EdgeGeometry;
  selected: boolean;
  decoration?: Decoration;
  ghost?: boolean;
}

/** An edge's line and arrowheads, with a wide invisible stroke that takes the pointer. */
function EdgeViewImpl({ edge, geometry, selected, decoration, ghost }: EdgeViewProps) {
  const width = edge.style?.strokeWidth ?? DEFAULT_EDGE_WIDTH;
  const classes = ["bp-edge", `routing-${edge.routing}`, edge.style?.color ? "custom-color" : "", selected ? "selected" : "", decoration ? `deco-${decoration.tone} tone-${decoration.tone}` : "", ghost ? "bp-ghost" : ""].filter(Boolean);
  return (
    <g
      className={classes.join(" ")}
      data-edge-id={ghost ? undefined : edge.id}
      data-ghost-id={ghost ? edge.id : undefined}
      data-routing={edge.routing}
      data-arrow-start={edge.arrowStart}
      data-arrow-end={edge.arrowEnd}
      style={edge.style?.color ? ({ "--color": edge.style.color } as CSSProperties) : undefined}
    >
      {decoration?.title && <title>{decoration.title}</title>}
      {decoration && <path className="bp-edge-under" d={geometry.outline} strokeWidth={width + 8} />}
      <path className="line" d={geometry.line} strokeWidth={selected ? width + 0.75 : width} strokeDasharray={edge.style?.dashed ? `${width * 4} ${width * 3}` : undefined} />
      <Head shape={geometry.startHead} />
      <Head shape={geometry.endHead} />
      {!ghost && <path className="hit" d={geometry.outline} strokeWidth={14} />}
    </g>
  );
}

export const EdgeView = memo(EdgeViewImpl);

/** An edge's label in a pill at its middle, drawn above the nodes so it stays readable. */
function EdgeLabelImpl({ edge, at, selected, ghost, hidden }: { edge: BoardEdge; at: Point; selected: boolean; ghost?: boolean; hidden?: boolean }) {
  if (!edge.label || hidden) return null;
  const measure = measureFor(LABEL_SIZE);
  const text = truncated(edge.label.split("\n")[0] ?? "", LABEL_MAX_WIDTH, measure);
  const width = measure(text) + 14;
  const height = LABEL_SIZE + 9;
  return (
    <g className={`bp-edge-label${selected ? " selected" : ""}${ghost ? " bp-ghost" : ""}`} data-edge-id={ghost ? undefined : edge.id}>
      <rect x={at.x - width / 2} y={at.y - height / 2} width={width} height={height} rx={height / 2} />
      <text x={at.x} y={at.y + LABEL_SIZE * 0.36} textAnchor="middle" fontSize={LABEL_SIZE}>
        {text}
      </text>
    </g>
  );
}

export const EdgeLabel = memo(EdgeLabelImpl);
