import { describe, expect, test } from "bun:test";
import { snippetOf, tokenize, truncated, wrapText } from "../core/text.ts";

const measure = (text: string) => text.length * 10;

describe("wrapping text", () => {
  test("wraps at spaces, keeps line breaks, and splits words too long for a line", () => {
    expect(wrapText("API Gateway with rate limits", 120, measure)).toEqual(["API Gateway", "with rate", "limits"]);
    expect(wrapText("one\ntwo", 120, measure)).toEqual(["one", "two"]);
    expect(wrapText("Supercalifragilistic", 80, measure)).toEqual(["Supercal", "ifragili", "stic"]);
  });

  test("cuts what doesn't fit, ending the last line with an ellipsis", () => {
    expect(wrapText("a b c d e f", 30, measure, 2)).toEqual(["a b", "c d…"].map((line) => truncated(line, 30, measure)));
    expect(truncated("Orders service", 80, measure)).toBe("Orders…");
    expect(truncated("Orders", 80, measure)).toBe("Orders");
  });
});

describe("file card snippets", () => {
  const file = "line 1\nline 2\n\tline 3\nline 4\n";

  test("shows the named lines, from a start onwards, or the first lines", () => {
    expect(snippetOf(file, 2, 3)).toEqual({ firstLine: 2, lines: ["line 2", "  line 3"], outOfRange: false });
    expect(snippetOf(file, 3)).toEqual({ firstLine: 3, lines: ["  line 3", "line 4"], outOfRange: false });
    expect(snippetOf(file, undefined, undefined, 2)).toEqual({ firstLine: 1, lines: ["line 1", "line 2"], outOfRange: false });
  });

  test("a start past the end of the file is out of range", () => {
    expect(snippetOf(file, 10, 12)).toEqual({ firstLine: 10, lines: [], outOfRange: true });
  });
});

test("tokenize colours comments, strings, numbers, keywords and type names", () => {
  expect(tokenize('export const answer: Answer = "42" + 7; // why')).toEqual([
    { text: "export", kind: "keyword" },
    { text: " ", kind: "plain" },
    { text: "const", kind: "keyword" },
    { text: " answer: ", kind: "plain" },
    { text: "Answer", kind: "type" },
    { text: " = ", kind: "plain" },
    { text: '"42"', kind: "string" },
    { text: " + ", kind: "plain" },
    { text: "7", kind: "number" },
    { text: "; ", kind: "plain" },
    { text: "// why", kind: "comment" },
  ]);
  expect(tokenize("plain words only").map(({ kind }) => kind)).toEqual(["plain"]);
});
