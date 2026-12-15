# Blueprint

A [Mirador](https://getmirador.app) app plugin: a vector whiteboard for system design that you and the agent draw on together. Boards are `.board.json` files that diff cleanly in git, and they export to and import from Excalidraw.

This is the document model, the operations and the agent's side. The interactive canvas is still to come: for now the view shows the board as the agent reads it.

## Layout

- `plugin.json`, `icon.svg`, `guide.md`: the plugin's manifest, its icon, and the guide the agent reads with `plugin_guide`.
- `host.ts`: the `AppHost` Mirador loads, with its `export_excalidraw` task.
- `core/model.ts`: the `.board.json` format (schema version 1).
- `core/document.ts`: parsing with checks, and the canonical serializer.
- `core/ops.ts`: the operations, each with its exact inverse.
- `core/layout.ts`: `auto_layout`.
- `core/describe.ts`: the board in words, for the agent.
- `core/excalidraw.ts`: Excalidraw import and export.
- `mirador/api.ts`: the parts of Mirador's plugin API (36) Blueprint uses, copied, since Mirador doesn't publish them.
- `view/main.tsx`: the view, bundled into `dist/view.js` by `scripts/build-view.ts`.

## Develop

```sh
bun install
bun run typecheck
bun test
bun run build
```
