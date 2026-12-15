import { describe, expect, test } from "bun:test";
import type { GitRefs } from "../mirador/api.ts";
import { baselineSource, isViewableRef, OFF } from "../view/gitDiff.ts";

const HEAD = "b50f1ceb90d47f58bf454d2b4866cc79b344093f";
const TAGGED = "09d91da64d4b7d44b42783008b699e8e372ebe43";
const refs: GitRefs = { head: HEAD, tags: [{ name: "v1.0", commit: TAGGED, date: "2026-01-05T10:00:00Z" }] };

describe("baselineSource", () => {
  test("nothing to read while off, outside a repository, or before its first commit", () => {
    expect(baselineSource(OFF, refs, 0)).toBeNull();
    expect(baselineSource("HEAD", null, 0)).toBeNull();
    expect(baselineSource("HEAD", undefined, 0)).toBeNull();
    expect(baselineSource("HEAD", { head: null, tags: [] }, 0)).toBeNull();
  });

  test("HEAD and tags are read at their commit and kept by it, through git changes", () => {
    expect(baselineSource("HEAD", refs, 3)).toEqual({ read: HEAD, key: HEAD, commit: HEAD });
    expect(baselineSource("v1.0", refs, 3)).toEqual({ read: TAGGED, key: TAGGED, commit: TAGGED });
    expect(baselineSource("HEAD", refs, 4)!.key).toBe(baselineSource("HEAD", refs, 3)!.key);
  });

  test("a full SHA is kept forever; any other ref only until git changes", () => {
    expect(baselineSource(TAGGED.toUpperCase(), refs, 1)).toEqual({ read: TAGGED.toUpperCase(), key: TAGGED, commit: TAGGED });
    expect(baselineSource("main", refs, 1)).toEqual({ read: "main", key: "main@1", commit: null });
    expect(baselineSource("main", refs, 2)!.key).toBe("main@2");
    expect(baselineSource("v2.0", refs, 0)).toEqual({ read: "v2.0", key: "v2.0@0", commit: null });
  });
});

test("isViewableRef takes what Mirador lets a view name", () => {
  for (const ref of ["HEAD", "main", "HEAD~1", "origin/main", "v1.0.0+build.5", "v1^{commit}", "a1b2c3d"]) expect(isViewableRef(ref)).toBe(true);
  for (const ref of ["", "two words", "-x", "HEAD:file", "a\\b", "tab\there"]) expect(isViewableRef(ref)).toBe(false);
});
