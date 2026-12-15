# Blueprint

A [Mirador](https://getmirador.app) app plugin: a vector whiteboard for system design that you and the agent draw on together. Boards are `.board.json` files that diff cleanly in git, and they export to and import from Excalidraw.

It holds the document model, the operations, the agent's side and the interactive canvas.

## Using the canvas

- **Select** (V): click, Shift-click, or drag a marquee over empty canvas. A container's inside counts as empty canvas; grab a container by its header or border.
- **Pan**: scroll, Space-drag, a middle-button drag, or the Hand tool (H). **Zoom**: ⌘/Ctrl-scroll or pinch around the pointer, `+` `-` `0` (100%) `!` (fit), or the zoom buttons.
- **Draw**: Box (B, with the shape picker), Container (G), Sticky note (S), File card (F), Text (T) and Arrow (A). Click for the default size or drag a size. Arrows can also be dragged from a node's connection handles.
- **Edit**: drag to move (on the grid when Snap is on; Alt for free placement), the eight handles to resize, a selected edge's bends to reroute it. Double-click or Enter edits a label in place: Enter saves, Escape leaves it. Arrow keys nudge, Shift by one. Delete removes. ⌘A selects everything.
- The inspector edits what is selected; Auto layout, Excalidraw export and import (from a file, or by pasting a drawing) are in the toolbar.
- The view is kept per board in the app's storage, never in the board's file. What the agent changed last is highlighted until you work on the board.
- **Compare** (in a git repository): mark what changed on the board since HEAD, `main`, a tag, or any ref you type (`HEAD~1`, `origin/main`, a SHA). Added nodes and edges are green, changed ones amber with what changed in their tooltip, and removed ones come back as faint red ghosts (Show removed hides them). The strip under the toolbar counts the changes, lists them to select, and asks the agent about them. The marks follow your edits as you make them, and the comparison follows commits and moved tags. The choice is kept in the app's storage.

## Layout

- `plugin.json`, `icon.svg`, `guide.md`: the plugin's manifest, its icon, and the guide the agent reads with `plugin_guide`.
- `host.ts`: the `AppHost` Mirador loads, with its `export_excalidraw` task.
- `core/model.ts`: the `.board.json` format (schema version 1).
- `core/document.ts`: parsing with checks, and the canonical serializer.
- `core/ops.ts`: the operations, each with its exact inverse.
- `core/layout.ts`: `auto_layout`.
- `core/describe.ts`: the board in words, for the agent.
- `core/diff.ts`: how a board differs from what it was at a git ref, by the ids of its nodes and edges, with what changed in words, and the canvas's marks for it.
- `core/excalidraw.ts`: Excalidraw import and export.
- `mirador/api.ts`: the parts of Mirador's plugin API (36) Blueprint uses, copied, since Mirador doesn't publish them.
- `core/geometry.ts`, `core/viewport.ts`, `core/interaction.ts`, `core/text.ts`, `core/paths.ts`, `core/selection.ts`: the canvas's pure parts: edge paths and arrowheads, pan and zoom, the operations a gesture commits, text wrapping and file snippets, workspace paths, and the selection told to Mirador.
- `view/`: the canvas, bundled into `dist/view.js` by `scripts/build-view.ts`. `view/board/BoardCanvas.tsx` is the reusable canvas; it takes `readOnly`, `decorations` (tones on nodes and edges, and ghosts of removed ones) for diff and review views. `view/App.tsx` puts it together with the toolbar, inspector, banners and Mirador's bridge. `view/gitDiff.ts` reads the board at the chosen git ref (plugin API 21's `gitRefs`, `readFileAt` and `onGitChange`) and keeps the comparison.
- `harness/`: a page and server that run the view against the real `host.ts`, with a fake `window.mirador` that records what the view does. `bun run harness` serves it on a fixture workspace. `harness/git.ts` answers the git calls with real git, as Mirador does; `startUiSession({ git: true })` makes the fixture a repository with history (tags v1.0 and v1.1 on `main`, HEAD on a branch).
- `ui/`: Playwright tests of the canvas through the harness.

## Develop

```sh
bun install
bun run typecheck
bun test
bun run build
bunx playwright install chromium webkit    # once, for test:ui
bun run test:ui    # the canvas in Chromium, then WebKit
```
