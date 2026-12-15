import { writeFile } from "node:fs/promises";
import { describeBoard } from "./core/describe.ts";
import { parseBoard, serializeBoard } from "./core/document.ts";
import { exportToExcalidraw } from "./core/excalidraw.ts";
import { slugify } from "./core/ids.ts";
import { emptyBoard, type BoardDocument } from "./core/model.ts";
import { applyOperation } from "./core/ops.ts";
import { plural } from "./core/words.ts";
import type { AppHost } from "./mirador/api.ts";

/**
 * Where export_excalidraw writes, next to the board. A task isn't told its document's file name, so the drawing is
 * named after the board's title.
 */
export const excalidrawFileFor = (board: BoardDocument) => `${slugify(board.title) || "board"}.excalidraw`;

const host: AppHost<BoardDocument> = {
  parse: parseBoard,
  serialize: serializeBoard,
  apply: (document, operation) => applyOperation(document, operation),
  describe: describeBoard,
  create: () => emptyBoard(),
  tasks: {
    export_excalidraw: {
      title: "Export the board as an Excalidraw drawing, <title>.excalidraw, next to it",
      async run({ document, file }) {
        const name = excalidrawFileFor(document);
        await writeFile(file(name), exportToExcalidraw(document));
        return `Wrote ${name} next to the board: ${plural(document.nodes.length, "node")} and ${plural(document.edges.length, "edge")}. Open it at excalidraw.com, or import it back with the import_excalidraw operation.`;
      },
    },
  },
};

export default host;
