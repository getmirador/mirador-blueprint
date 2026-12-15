import { describe, expect, test } from "bun:test";
import { folderOf, isBoardFile, nameOf, workspacePathToRelative } from "../core/paths.ts";

describe("workspacePathToRelative", () => {
  test("a board at the workspace's root reads workspace paths as they are", () => {
    expect(workspacePathToRelative("arch.board.json", "src/index.ts")).toBe("src/index.ts");
    expect(workspacePathToRelative("arch.board.json", "README.md")).toBe("README.md");
  });

  test("a nested board leads up to the root", () => {
    expect(workspacePathToRelative("docs/arch.board.json", "src/index.ts")).toBe("../src/index.ts");
    expect(workspacePathToRelative("docs/design/arch.board.json", "src/app/main.ts")).toBe("../../src/app/main.ts");
    expect(workspacePathToRelative("docs/arch.board.json", "README.md")).toBe("../README.md");
  });

  test("files beside the board or below it stay below it", () => {
    expect(workspacePathToRelative("docs/arch.board.json", "docs/notes.md")).toBe("notes.md");
    expect(workspacePathToRelative("docs/arch.board.json", "docs/adr/0001.md")).toBe("adr/0001.md");
    expect(workspacePathToRelative("docs/design/arch.board.json", "docs/notes.md")).toBe("../notes.md");
  });

  test("a folder named like the file is still a folder; no board file reads from the root", () => {
    expect(workspacePathToRelative("src/arch.board.json", "src")).toBe("../src");
    expect(workspacePathToRelative(undefined, "src/index.ts")).toBe("src/index.ts");
    expect(workspacePathToRelative("./docs/arch.board.json", "./src//index.ts")).toBe("../src/index.ts");
  });
});

test("names, folders and board files", () => {
  expect(nameOf("docs/arch.board.json")).toBe("arch.board.json");
  expect(folderOf("docs/arch.board.json")).toBe("docs");
  expect(folderOf("arch.board.json")).toBe("");
  expect(isBoardFile("docs/arch.board.json")).toBe(true);
  expect(isBoardFile("docs/board.json")).toBe(false);
});
