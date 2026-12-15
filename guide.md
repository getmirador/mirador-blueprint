# Working in Blueprint

Blueprint is a whiteboard for system design that you and the user draw on together. A board is a `.board.json` file in the workspace: boxes for services, databases, queues and decisions, containers for groups and swimlanes, sticky notes, cards for the repository's own files, free text, and arrows between them. The user sees every change you apply at once, with what you touched highlighted, and can undo it.

## Opening a board

- `app_open({ app: "blueprint", file: "docs/architecture.board.json" })` opens a board, and starts an empty one when the file doesn't exist yet. Name boards `<something>.board.json` and keep them in the repository, beside the code they describe.
- Change a board only with `apply`, never by writing its file with your own tools: an operation is recorded as yours, can be undone, and checks what it does.

## Reading the board

`app_state` gives the board in words:

- a heading with the title, counts and grid;
- every node, one per line, as `id kind “label” @(x,y) width×height; style, #tags, body`, with what a container holds indented under it. Nodes are listed back to front, so a later sibling draws on top. A file card also shows `path:start-end (symbol)`.
- every edge, as `id: from → to “label” [routing, …]`. An end written `pg.left` is attached to that side; otherwise the side facing the other end is used.
- **Warnings**: nodes that overlap, and nodes that reach outside their container. Fix them before you finish.

When the user has selected something in the board, `app_state` quotes it after the board, and the latest changes say who made them. A change marked "(the user undid it)" shouldn't be made again unless they ask.

## Coordinates

- Board pixels: x grows right, y grows down, and a node's `x`,`y` is its top-left corner.
- Every node's position is absolute, also inside a container. A container is just a node drawn beneath the nodes whose `parentId` names it. Moving a container moves everything inside it.
- The grid is 20 px by default. Put nodes on multiples of it.
- Default sizes, used when you give none: box 160×80, container 480×320, sticky 180×140, file card 240×96, text 200×40.
- Leave about 80 px between columns and 40 px between rows, so arrows and their labels have room. Inside a container, keep 40 px from its sides and 56 px from its top, where its label sits.

## Ids

Nodes and edges share one set of ids: 1 to 64 letters, digits, `-`, `_` or `.`. Give meaningful, stable ids such as `api-gw`, `orders-svc` or `pg-primary`: later operations, the user and git diffs all refer to them. Leave `id` out and Blueprint makes one from the label (`"Orders DB"` → `orders-db`) or, for an edge, from its ends (`api-gw-to-orders-svc`). Then use the id the result names.

## Operations

`apply` takes one operation at a time. Use `batch` to make many changes as one step, which the user undoes in one go. Any operation that is refused changes nothing, and its message says what to fix.

### Nodes

- `{"op":"add_node","id":"api-gw","kind":"box","shape":"rounded","label":"API Gateway","x":40,"y":80}`
  - `kind` is one of `box` (the default), `container`, `sticky`, `file` or `text`.
  - A box's `shape` is one of `rect` (the default), `rounded`, `diamond` (decisions), `cylinder` (databases), `ellipse` (actors, start and end) or `cloud` (external systems, the internet).
  - Optional fields: `width` and `height`; `body` for longer text; `parentId`, a container's id; `tags`, a list of short strings; `index`, its place in the drawing order (0 is the back; the default is the front).
  - `style` takes any of `fill`, `stroke` and `color` (the text), as `"#1e88e5"`, `"#fff"` or `"teal"`, plus `dashed` (true or false) and `fontSize`.
- `{"op":"update_node","id":"api-gw","label":"Gateway","body":"Rate limits per key","style":{"fill":"#e7f5ff"},"tags":["edge"]}`
  - It changes the fields you give and leaves the rest. `style` merges into the node's style.
  - `null` removes an optional field (`"body": null`) or one style field (`"style": {"fill": null}`).
  - Position, size and container have operations of their own (below). Neither the id nor the kind changes: add a new node and delete the old one instead.
- `{"op":"move_nodes","ids":["vpc","cdn"],"dx":200,"dy":0}` moves nodes by an amount. `{"op":"move_nodes","positions":[{"id":"cdn","x":0,"y":400}]}` puts each listed node where given.
  - Either way, everything inside a moved container moves with it.
  - An edge whose two ends moved by the same amount keeps its bends in place relative to them.
- `{"op":"resize_node","id":"vpc","width":720,"height":400}` changes a node's size. Add `x` and `y` to move its top-left corner too. Nothing inside it moves.
- `{"op":"delete_nodes","ids":["legacy-cache"]}` deletes nodes and every edge attached to them. Nodes inside a deleted container move up to that container's own container, or out to the board.
- `{"op":"set_parent","ids":["api-gw","orders-svc"],"parentId":"vpc"}` puts nodes in a container. `"parentId": null` takes them out. Nothing moves. Only containers hold nodes, and a container can't end up inside itself.
- `{"op":"reorder_node","id":"note","to":"front"}` changes a node's place in the drawing order. `to` is `"front"`, `"back"`, `"forward"`, `"backward"`, or a position from 0 (the back).

### Edges

- `{"op":"add_edge","id":"gw-to-orders","from":"api-gw","to":"orders-svc","label":"REST"}` adds an edge.
  - An end is a node id, or `{"nodeId":"pg","port":"left"}` to attach it to one side: `auto` (the default), `top`, `right`, `bottom` or `left`.
  - `routing` is `"orthogonal"` (the default: right-angled), `"curved"` or `"straight"`.
  - `waypoints` lists points the edge must pass through, as `[{"x":300,"y":40}]`.
  - `arrowStart` (default `"none"`) and `arrowEnd` (default `"arrow"`) are each one of `"none"`, `"arrow"`, `"dot"` or `"diamond"`.
  - `style` takes any of `color`, `dashed` and `strokeWidth`.
- `{"op":"update_edge","id":"gw-to-orders","label":"gRPC","style":{"dashed":true}}` changes the fields you give, including `from` and `to`. `null` removes the label, the waypoints, or a style field.
- `{"op":"delete_edges","ids":["gw-to-orders"]}` deletes edges.

### The board

- `{"op":"set_meta","title":"Checkout architecture","gridSize":20,"snapToGrid":true}` changes the board's own settings. `null` removes `gridSize`, `snapToGrid` or `viewport`.
- `{"op":"auto_layout","direction":"right"}` lays out the nodes outside every container in layers that follow the edges, starting where they are now.
  - `"parentId":"vpc"` lays out what one container holds instead, inside it, and grows the container when they don't fit.
  - `direction` is `"right"` (the default) or `"down"`. `gap` (default 40) is the space between nodes of a layer, and `layerGap` (default 80) the space between layers.
  - A container's nodes move with it, so lay out the inner containers first, then the board.
  - Bends of edges whose ends moved apart are cleared.
- `{"op":"replace_board","board":{…a whole .board.json…}}` replaces the whole board. Prefer the smaller operations.
- `{"op":"import_excalidraw","excalidraw":"…the .excalidraw file's text…","mode":"replace"}` brings in an Excalidraw drawing (see below).

### Many changes as one: batch

`{"op":"batch","ops":[…]}` applies its operations in order. They see each other's results, so a later operation can use the ids an earlier one made. When one is refused, none is applied, and the message names the one that failed. Lay out a whole diagram in one batch:

```json
{"op":"batch","ops":[
  {"op":"set_meta","title":"Checkout"},
  {"op":"add_node","id":"vpc","kind":"container","label":"AWS VPC","x":200,"y":0,"width":720,"height":220,"style":{"fill":"#e7f5ff"}},
  {"op":"add_node","id":"user","kind":"box","shape":"ellipse","label":"Shopper","x":0,"y":80,"width":120,"height":80},
  {"op":"add_node","id":"api-gw","kind":"box","shape":"rounded","label":"API Gateway","x":240,"y":80,"parentId":"vpc"},
  {"op":"add_node","id":"orders-svc","kind":"box","label":"Orders service","x":480,"y":80,"parentId":"vpc"},
  {"op":"add_node","id":"orders-db","kind":"box","shape":"cylinder","label":"Orders DB","x":720,"y":80,"parentId":"vpc"},
  {"op":"add_edge","from":"user","to":"api-gw","label":"HTTPS"},
  {"op":"add_edge","from":"api-gw","to":"orders-svc"},
  {"op":"add_edge","from":"orders-svc","to":"orders-db","label":"SQL"}
]}
```

## Cards for the repository's files

A file card points at code: `{"op":"add_node","kind":"file","id":"checkout-handler","filePath":"src/checkout/handler.ts","lineStart":12,"lineEnd":48,"symbol":"handleCheckout","label":"Checkout handler","x":440,"y":300}`.

- `filePath` is the path from the workspace's root, with `/` between folders. It can't be absolute or lead out of the workspace.
- `lineStart` and `lineEnd` (1-based) and `symbol` are optional. `lineEnd` needs `lineStart`.
- Connect cards to the boxes they implement, so the diagram leads to the code. When the code moves, update the card's lines.

## Excalidraw

- **Export:** `app_run({ task: "export_excalidraw" })` writes the board as an Excalidraw drawing next to it.
  - The file is named after the board's title, e.g. `checkout.excalidraw` for "Checkout", because a task isn't told its board's file name. Set a title before exporting, so two boards don't write the same file.
  - Containers become frames (inner ones rectangles), shapes keep their look, labels are bound to their shapes, and arrows are bound to what they join.
- **Import:** read the `.excalidraw` file yourself, then apply `{"op":"import_excalidraw","excalidraw":"<its text>","mode":"replace"}`.
  - `"mode": "add"` adds the drawing to what is on the board, with ids that don't clash, instead of replacing the board's nodes and edges.
  - Frames become containers. Rectangles, ellipses and diamonds become boxes. Free text becomes text nodes. A text grouped with one shape, inside it, becomes that shape's label.
  - Arrows and lines become edges. A loose end is joined to the shape it ends at, within 24 px.
  - Freehand drawings, images, and arrows that aren't near any shape are left out, and the result says how many.
  - A drawing Blueprint exported comes back as it was, with cylinders, sticky notes, file cards, ports and tags, plus whatever was changed in Excalidraw since.
- The undo of an import puts back the whole board as it was before.

## Design tips

- Plan the layout before you add nodes: one column or row per tier (clients, edge, services, data), left to right in the direction requests flow.
- Don't overlap boxes, and keep every node inside its container's bounds. `app_state` warns of both.
- Put what belongs together in a container (a VPC, a cluster, a team's services, a swimlane), and give the container a light `fill`.
- Label edges with what flows (`"HTTPS"`, `"OrderPlaced event"`, `"SQL"`). Use `dashed` for asynchronous or optional flows.
- Use shapes for meaning: `cylinder` for stores, `diamond` for decisions, `cloud` for third parties, `ellipse` for people and start and end points. Keep `sticky` notes for open questions and TODOs.
- Build the first draft in one `batch`, then refine with small operations, so the user can follow and undo each step.
