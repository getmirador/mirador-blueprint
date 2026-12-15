import { memo, type CSSProperties, type ReactNode } from "react";
import type { Rect } from "../../core/geometry.ts";
import type { BoardNode, BoxShape, FileNode } from "../../core/model.ts";
import { nameOf } from "../../core/paths.ts";
import { snippetOf, tokenize, truncated, wrapText } from "../../core/text.ts";
import { measureFor } from "./measure.ts";
import type { Decoration, FileContent } from "./types.ts";

export interface NodeViewProps {
  node: BoardNode;
  x: number;
  y: number;
  width: number;
  height: number;
  selected: boolean;
  decoration?: Decoration;
  ghost?: boolean;
  /** The file a file card shows, as far as it has been read. */
  content?: FileContent;
  dropTarget?: boolean;
  connectTarget?: boolean;
  /** The label is being edited in place, so the canvas doesn't draw it too. */
  editing?: boolean;
}

const DEFAULT_FONT_SIZE: Record<BoardNode["kind"], number> = { box: 14, container: 13, sticky: 14, file: 12.5, text: 16 };
const CONTAINER_HEADER = 32;
const FILE_HEADER = 26;
const FILE_PATH_ROW = 18;
const CODE_SIZE = 11;
const CODE_LINE = 14.5;
const TAG_HEIGHT = 16;

/** Where a text line's baseline goes so that the line's box starts at `top`. */
const baseline = (top: number, size: number, lineHeight: number) => top + (lineHeight - size) / 2 + size * 0.8;

interface TextBlockProps {
  area: Rect;
  label: string;
  body?: string;
  size: number;
  align: "center" | "left";
  valign: "middle" | "top";
  weight?: number;
  hideLabel?: boolean;
}

/** A label, and a body under it in smaller type, wrapped to the area and cut to what fits. */
function TextBlock({ area, label, body, size, align, valign, weight = 600, hideLabel }: TextBlockProps) {
  if (area.width <= 4 || area.height <= 4) return null;
  const labelLine = size * 1.25;
  const bodySize = Math.max(10, size - 2.5);
  const bodyLine = bodySize * 1.35;
  const labelLines = label === "" || hideLabel ? [] : wrapText(label, area.width, measureFor(size, weight), Math.max(1, Math.floor(area.height / labelLine)));
  const roomForBody = area.height - labelLines.length * labelLine - (labelLines.length > 0 ? 4 : 0);
  const bodyLines = body && roomForBody >= bodyLine ? wrapText(body, area.width, measureFor(bodySize), Math.floor(roomForBody / bodyLine)) : [];
  const total = labelLines.length * labelLine + (bodyLines.length > 0 ? bodyLines.length * bodyLine + (labelLines.length > 0 ? 4 : 0) : 0);
  const top = valign === "middle" ? area.y + (area.height - total) / 2 : area.y;
  const x = align === "center" ? area.x + area.width / 2 : area.x;
  const anchor = align === "center" ? "middle" : "start";
  const bodyTop = top + labelLines.length * labelLine + (labelLines.length > 0 ? 4 : 0);
  return (
    <>
      {labelLines.length > 0 && (
        <text className="label" x={x} textAnchor={anchor} fontSize={size} fontWeight={weight}>
          {labelLines.map((line, index) => (
            <tspan key={index} x={x} y={baseline(top + index * labelLine, size, labelLine)}>
              {line}
            </tspan>
          ))}
        </text>
      )}
      {bodyLines.length > 0 && (
        <text className="body" x={x} textAnchor={anchor} fontSize={bodySize}>
          {bodyLines.map((line, index) => (
            <tspan key={index} x={x} y={baseline(bodyTop + index * bodyLine, bodySize, bodyLine)}>
              {line}
            </tspan>
          ))}
        </text>
      )}
    </>
  );
}

/** The tags as small pills in a row from `x`, as many as fit in `width`. */
function Tags({ tags, x, y, width }: { tags: readonly string[]; x: number; y: number; width: number }) {
  const measure = measureFor(10, 600);
  const pills: ReactNode[] = [];
  let at = x;
  for (const tag of tags) {
    const pillWidth = measure(`#${tag}`) + 10;
    if (at + pillWidth > x + width) break;
    pills.push(
      <g key={tag} className="bp-tag">
        <rect x={at} y={y} width={pillWidth} height={TAG_HEIGHT} rx={TAG_HEIGHT / 2} />
        <text x={at + 5} y={baseline(y, 10, TAG_HEIGHT)}>
          #{tag}
        </text>
      </g>,
    );
    at += pillWidth + 4;
  }
  return <>{pills}</>;
}

const CLOUD: [number, number][][] = [
  [[0.25, 0.95]],
  [[0.1, 0.95], [0.02, 0.82], [0.05, 0.68]],
  [[0, 0.55], [0.08, 0.4], [0.2, 0.4]],
  [[0.2, 0.22], [0.36, 0.1], [0.52, 0.14]],
  [[0.6, 0.03], [0.8, 0.04], [0.86, 0.2]],
  [[0.98, 0.22], [1.02, 0.4], [0.95, 0.5]],
  [[1.02, 0.62], [0.98, 0.9], [0.8, 0.95]],
];

function cloudPath({ x, y, width, height }: Rect): string {
  const at = ([px, py]: [number, number]) => `${x + px * width} ${y + py * height}`;
  const [[start], ...curves] = CLOUD as [[[number, number]], ...[number, number][][]];
  return `M ${at(start)} ${curves.map((points) => `C ${points.map(at).join(" ")}`).join(" ")} Z`;
}

/** The outline of a box of each shape, and the area its text goes in. */
function boxShape(shape: BoxShape, rect: Rect): { outline: ReactNode; text: Rect } {
  const { x, y, width, height } = rect;
  const inset = (dx: number, dy: number, shiftY = 0): Rect => ({ x: x + dx, y: y + dy + shiftY, width: Math.max(0, width - 2 * dx), height: Math.max(0, height - 2 * dy) });
  switch (shape) {
    case "rounded":
      return { outline: <rect className="shape" x={x} y={y} width={width} height={height} rx={Math.min(16, height / 4, width / 4)} />, text: inset(12, 8) };
    case "diamond":
      return { outline: <polygon className="shape" points={`${x + width / 2},${y} ${x + width},${y + height / 2} ${x + width / 2},${y + height} ${x},${y + height / 2}`} />, text: inset(width * 0.22, height * 0.2) };
    case "ellipse":
      return { outline: <ellipse className="shape" cx={x + width / 2} cy={y + height / 2} rx={width / 2} ry={height / 2} />, text: inset(width * 0.15, height * 0.15) };
    case "cloud":
      return { outline: <path className="shape" d={cloudPath(rect)} />, text: inset(width * 0.17, height * 0.2, height * 0.06) };
    case "cylinder": {
      const ry = Math.min(14, height * 0.16);
      const rx = width / 2;
      const body = `M ${x} ${y + ry} L ${x} ${y + height - ry} A ${rx} ${ry} 0 0 0 ${x + width} ${y + height - ry} L ${x + width} ${y + ry} Z`;
      return {
        outline: (
          <>
            <path className="shape" d={body} />
            <ellipse className="shape cylinder-top" cx={x + rx} cy={y + ry} rx={rx} ry={ry} />
          </>
        ),
        text: { x: x + 10, y: y + 2 * ry, width: Math.max(0, width - 20), height: Math.max(0, height - 3 * ry) },
      };
    }
    default:
      return { outline: <rect className="shape" x={x} y={y} width={width} height={height} rx={3} />, text: inset(12, 8) };
  }
}

function lineRange(node: FileNode): string {
  if (node.lineStart === undefined) return "";
  return node.lineEnd !== undefined && node.lineEnd !== node.lineStart ? `L${node.lineStart}–${node.lineEnd}` : `L${node.lineStart}`;
}

/** A card for a file of the workspace: its name, path and lines, then the lines themselves as the file has them now. */
function FileCard({ node, rect, content, hideLabel }: { node: FileNode; rect: Rect; content?: FileContent; hideLabel?: boolean }) {
  const { x, y, width, height } = rect;
  const padding = 10;
  const range = lineRange(node);
  const rangeWidth = range === "" ? 0 : measureFor(10.5, 400, true)(range) + 8;
  const title = node.label === "" ? nameOf(node.filePath) : node.label;
  const labelSize = node.style?.fontSize ?? DEFAULT_FONT_SIZE.file;
  const where = `${node.filePath}${node.symbol ? ` · ${node.symbol}` : ""}`;
  const codeTop = y + FILE_HEADER + FILE_PATH_ROW + 4;
  const codeHeight = y + height - 6 - codeTop;
  const linesFit = Math.max(0, Math.floor((codeHeight - 4) / CODE_LINE));
  const codeArea: Rect = { x: x + 6, y: codeTop, width: width - 12, height: codeHeight };
  let code: ReactNode = null;
  if (codeHeight >= CODE_LINE && linesFit > 0) {
    if (!content || content.state === "loading") {
      code = (
        <text className="status" x={codeArea.x + 8} y={baseline(codeTop + 3, CODE_SIZE, CODE_LINE)} fontSize={CODE_SIZE}>
          Loading…
        </text>
      );
    } else if (content.state === "missing") {
      code = (
        <text className="status missing" x={codeArea.x + 8} y={baseline(codeTop + 3, CODE_SIZE, CODE_LINE)} fontSize={CODE_SIZE}>
          {truncated(content.message, codeArea.width - 16, measureFor(CODE_SIZE))}
        </text>
      );
    } else {
      const snippet = snippetOf(content.text, node.lineStart, node.lineEnd, Math.max(linesFit, 1));
      if (snippet.outOfRange) {
        code = (
          <text className="status missing" x={codeArea.x + 8} y={baseline(codeTop + 3, CODE_SIZE, CODE_LINE)} fontSize={CODE_SIZE}>
            {`The file has no line ${snippet.firstLine}.`}
          </text>
        );
      } else {
        const mono = measureFor(CODE_SIZE, 400, true);
        const shown = snippet.lines.slice(0, linesFit);
        const gutter = mono(String(snippet.firstLine + shown.length - 1)) + 10;
        const codeX = codeArea.x + 6 + gutter;
        const codeWidth = codeArea.x + codeArea.width - 6 - codeX;
        code = (
          <g className="snippet" data-first-line={snippet.firstLine}>
            {shown.map((line, index) => {
              const top = codeTop + 3 + index * CODE_LINE;
              const fitted = truncated(line, codeWidth, mono);
              return (
                <g key={index}>
                  <text className="gutter" x={codeArea.x + 4 + gutter - 6} y={baseline(top, CODE_SIZE, CODE_LINE)} fontSize={CODE_SIZE} textAnchor="end">
                    {snippet.firstLine + index}
                  </text>
                  <text className="code" x={codeX} y={baseline(top, CODE_SIZE, CODE_LINE)} fontSize={CODE_SIZE} xmlSpace="preserve">
                    {tokenize(fitted).map((token, at) => (
                      <tspan key={at} className={token.kind === "plain" ? undefined : `tok-${token.kind}`}>
                        {token.text}
                      </tspan>
                    ))}
                  </text>
                </g>
              );
            })}
          </g>
        );
      }
    }
  }
  return (
    <>
      <rect className="shape" x={x} y={y} width={width} height={height} rx={8} />
      <path className="header" d={`M ${x + 0.75} ${y + FILE_HEADER} V ${y + 8} Q ${x + 0.75} ${y + 0.75} ${x + 8} ${y + 0.75} H ${x + width - 8} Q ${x + width - 0.75} ${y + 0.75} ${x + width - 0.75} ${y + 8} V ${y + FILE_HEADER} Z`} />
      <path className="icon" d={`M ${x + padding} ${y + 7} h 7 l 3 3 v 9 h -10 Z M ${x + padding + 7} ${y + 7} v 3 h 3`} />
      {!hideLabel && (
        <text className="label" x={x + padding + 16} y={baseline(y + 4, labelSize, 18)} fontSize={labelSize} fontWeight={600}>
          {truncated(title, width - padding * 2 - 16 - rangeWidth, measureFor(labelSize, 600))}
        </text>
      )}
      {range !== "" && (
        <text className="range" x={x + width - padding} y={baseline(y + 5, 10.5, 18)} fontSize={10.5} textAnchor="end">
          {range}
        </text>
      )}
      <text className="path" x={x + padding} y={baseline(y + FILE_HEADER + 1, 10.5, FILE_PATH_ROW)} fontSize={10.5}>
        {truncated(where, width - padding * 2, measureFor(10.5, 400, true))}
      </text>
      {codeHeight >= CODE_LINE && <rect className="code-bg" x={codeArea.x} y={codeArea.y} width={codeArea.width} height={codeArea.height} rx={5} />}
      {code}
    </>
  );
}

/** One node, drawn for its kind and shape; containers take the pointer only on their header and border. */
function NodeViewImpl({ node, x, y, width, height, selected, decoration, ghost, content, dropTarget, connectTarget, editing }: NodeViewProps) {
  const rect = { x, y, width, height };
  const style = node.style ?? {};
  const size = style.fontSize ?? DEFAULT_FONT_SIZE[node.kind];
  const custom: Record<string, string> = {};
  if (style.fill) custom["--fill"] = style.fill;
  if (style.stroke) custom["--stroke"] = style.stroke;
  if (style.color) custom["--color"] = style.color;
  const classes = [
    "bp-node",
    `kind-${node.kind}`,
    node.kind === "box" ? `shape-${node.shape}` : "",
    style.fill ? "custom-fill" : "",
    style.stroke ? "custom-stroke" : "",
    style.color ? "custom-color" : "",
    style.dashed ? "dashed" : "",
    selected ? "selected" : "",
    decoration ? `deco-${decoration.tone} tone-${decoration.tone}` : "",
    ghost ? "bp-ghost" : "",
    dropTarget ? "bp-drop-target" : "",
    connectTarget ? "bp-connect-target" : "",
  ].filter(Boolean);
  const tags = node.tags ?? [];
  let content_: ReactNode;
  switch (node.kind) {
    case "box": {
      const { outline, text } = boxShape(node.shape, rect);
      const tagRoom = tags.length > 0 && height >= 56 ? TAG_HEIGHT + 6 : 0;
      content_ = (
        <>
          {outline}
          <TextBlock area={{ ...text, height: Math.max(0, text.height - tagRoom) }} label={node.label} body={node.body} size={size} align="center" valign="middle" hideLabel={editing} />
          {tagRoom > 0 && <Tags tags={tags} x={text.x} y={y + height - TAG_HEIGHT - 6} width={text.width} />}
        </>
      );
      break;
    }
    case "container": {
      const header = Math.min(CONTAINER_HEADER, height);
      const r = Math.min(10, width / 4, height / 4);
      const tagWidth = Math.min(width / 2, tags.reduce((sum, tag) => sum + measureFor(10, 600)(`#${tag}`) + 14, 0));
      content_ = (
        <>
          <rect className="shape" x={x} y={y} width={width} height={height} rx={r} pointerEvents="none" />
          <path className="header" pointerEvents="none" d={`M ${x} ${y + header} V ${y + r} Q ${x} ${y} ${x + r} ${y} H ${x + width - r} Q ${x + width} ${y} ${x + width} ${y + r} V ${y + header} Z`} />
          {!editing && (
            <text className="label" x={x + 12} y={baseline(y, size, header)} fontSize={size} fontWeight={650}>
              {truncated(node.label, width - 24 - tagWidth, measureFor(size, 650))}
            </text>
          )}
          {tags.length > 0 && <Tags tags={tags} x={x + width - tagWidth - 6} y={y + (header - TAG_HEIGHT) / 2} width={tagWidth} />}
          {node.body && height > header + 24 && (
            <text className="body" x={x + 12} y={baseline(y + header + 6, 11.5, 16)} fontSize={11.5}>
              {truncated(node.body.split("\n")[0] ?? "", width - 24, measureFor(11.5))}
            </text>
          )}
          <path className="bp-hit" data-hit="header" d={`M ${x} ${y + header} V ${y} H ${x + width} V ${y + header} Z`} />
          <rect className="bp-hit-border" x={x} y={y} width={width} height={height} rx={r} strokeWidth={10} />
        </>
      );
      break;
    }
    case "sticky": {
      const fold = Math.min(18, width / 6, height / 6);
      content_ = (
        <>
          <path className="shape" d={`M ${x} ${y} H ${x + width} V ${y + height - fold} L ${x + width - fold} ${y + height} H ${x} Z`} />
          <path className="fold" d={`M ${x + width} ${y + height - fold} L ${x + width - fold} ${y + height - fold} L ${x + width - fold} ${y + height} Z`} />
          <TextBlock area={{ x: x + 12, y: y + 10, width: width - 24, height: height - 20 - (tags.length > 0 ? TAG_HEIGHT + 4 : 0) }} label={node.label} body={node.body} size={size} align="left" valign="top" hideLabel={editing} />
          {tags.length > 0 && <Tags tags={tags} x={x + 12} y={y + height - TAG_HEIGHT - 8} width={width - 24 - fold} />}
        </>
      );
      break;
    }
    case "file":
      content_ = <FileCard node={node} rect={rect} content={content} hideLabel={editing} />;
      break;
    case "text":
      content_ = (
        <>
          <rect className="shape" x={x} y={y} width={width} height={height} rx={4} />
          <TextBlock area={{ x: x + 4, y: y + 2, width: width - 8, height: height - 4 }} label={node.label} body={node.body} size={size} align="left" valign="top" weight={500} hideLabel={editing} />
        </>
      );
      break;
  }
  return (
    <g className={classes.join(" ")} data-node-id={ghost ? undefined : node.id} data-ghost-id={ghost ? node.id : undefined} data-kind={node.kind} data-shape={node.kind === "box" ? node.shape : undefined} style={custom as CSSProperties}>
      {decoration?.title && <title>{decoration.title}</title>}
      {content_}
      {decoration && <rect className="bp-ring" x={x - 6} y={y - 6} width={width + 12} height={height + 12} rx={10} strokeWidth={3} />}
    </g>
  );
}

export const NodeView = memo(NodeViewImpl);
