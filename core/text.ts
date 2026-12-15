/** Measures how wide a line of text is drawn, in board pixels. */
export type Measure = (text: string) => number;

const ELLIPSIS = "…";

/** Cuts a line to fit `width`, ending it with an ellipsis. */
export function truncated(line: string, width: number, measure: Measure): string {
  if (measure(line) <= width) return line;
  let cut = line;
  while (cut.length > 0 && measure(`${cut}${ELLIPSIS}`) > width) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}${ELLIPSIS}`;
}

/**
 * The lines a text wraps to in `width`: at spaces where it can, mid-word where a word alone is too wide. With
 * `maxLines`, what doesn't fit is cut, the last line shown ending in an ellipsis.
 */
export function wrapText(text: string, width: number, measure: Measure, maxLines = Infinity): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/ +/)) {
      const candidate = line === "" ? word : `${line} ${word}`;
      if (measure(candidate) <= width) {
        line = candidate;
        continue;
      }
      if (line !== "") lines.push(line);
      line = word;
      while (line.length > 1 && measure(line) > width) {
        let fits = line.length - 1;
        while (fits > 1 && measure(line.slice(0, fits)) > width) fits--;
        lines.push(line.slice(0, fits));
        line = line.slice(fits);
      }
    }
    lines.push(line);
  }
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, Math.max(maxLines, 0));
  if (kept.length > 0) kept[kept.length - 1] = truncated(`${kept.at(-1)}${ELLIPSIS}`, width, measure).replace(/(…)+$/, ELLIPSIS);
  return kept;
}

/** How many lines a file card shows when it names no lines. */
export const SNIPPET_LINES = 8;

export interface Snippet {
  /** The number of the first line shown, from 1. */
  firstLine: number;
  lines: string[];
  /** The file has no such lines: it is shorter than lineStart. */
  outOfRange: boolean;
}

/** The lines of a file a card shows: lineStart to lineEnd, or from lineStart on, or the file's first lines; tabs as two spaces. */
export function snippetOf(content: string, lineStart?: number, lineEnd?: number, fallback = SNIPPET_LINES): Snippet {
  const all = content.replace(/\r\n?/g, "\n").replace(/\t/g, "  ").split("\n");
  if (all.at(-1) === "") all.pop();
  const first = Math.max(1, lineStart ?? 1);
  const last = lineEnd !== undefined && lineStart !== undefined ? Math.max(first, lineEnd) : first + fallback - 1;
  return { firstLine: first, lines: all.slice(first - 1, last), outOfRange: first > all.length };
}

export type TokenKind = "keyword" | "string" | "comment" | "number" | "type" | "plain";

export interface Token {
  text: string;
  kind: TokenKind;
}

const KEYWORDS = new Set(
  "abstract as async await break case catch class const continue def default defer delete do elif else enum export extends false final finally fn for from func function go if impl implements import in interface is let match mod module mut new nil none null package private protected pub public return self static struct super switch this throw throws true try type typeof undefined use val var void where while with yield".split(" "),
);

const TOKEN = /(\/\/.*|#(?![{\[]).*|--\s.*|\/\*.*?\*\/|"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|(\b\d[\d_]*(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)/g;

/** A line of code split into coloured parts: comments, strings, numbers, keywords and capitalised names; good enough for a card, for most languages. */
export function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  const plain = (end: number) => {
    if (end > at) tokens.push({ text: line.slice(at, end), kind: "plain" });
  };
  for (const match of line.matchAll(TOKEN)) {
    const [text, quotedOrComment, number, word] = match;
    const kind: TokenKind = quotedOrComment
      ? /^(\/\/|#|--|\/\*)/.test(quotedOrComment) ? "comment" : "string"
      : number
        ? "number"
        : word && KEYWORDS.has(word)
          ? "keyword"
          : word && /^[A-Z]/.test(word)
            ? "type"
            : "plain";
    if (kind === "plain") continue;
    plain(match.index);
    tokens.push({ text, kind });
    at = match.index + text.length;
  }
  plain(line.length);
  return tokens;
}
