# Project mind boards

Open a project zone’s **Files** button, choose **Boards**, then **New board**. Give it a name and select **Create**. A board saves in local app data and belongs to the project, including its linked Git worktrees.

## On the project board

Each board sits in its project's zone on the canvas, as a tile among the zone's sessions. Agents' edits appear in the tile as they are saved. It pans and zooms with the canvas, and the board inside it is edited in place: drag frames and parts, select one for its actions, use the arrow keys, and press ⌘Z to undo. When something is selected, its actions take over the tile's title row, so they never cover the board. Paste (⌘V) or drop screenshots on the tile to add them.

- A new tile shows the whole board: at native size up to 1200 px wide (wider boards scale to fit) and as tall as that makes it, up to 900 px. Drag its right edge, bottom edge or bottom-right corner to give it any width and height; the board then fits the new size until the owner zooms.
- The board pans and zooms inside the tile. A pinch (or ⌘/Ctrl and the wheel) over it zooms the board about the pointer, never the canvas. While the board runs past the tile, the wheel and Space-drag move around in it; while the whole board is in view, both go to the canvas. The zoom control at the tile's bottom left (shown on hover) has −, the zoom (click for actual size), ＋ and **Fit**. The view is not saved: a tile opens fitted.
- **Expand** (or the board's name) opens the full editor: its own zoom, **Rename**, the full-size image view and **Cut a part**. Double-clicking an image in the tile opens it there.
- **Hide from board** takes the tile off the canvas. The board stays in **Files → Boards**, whose eye button shows or hides each board. Opening a board from that list opens the full editor.
- The tile's place is kept in `<board>.tile.json` beside the board (`shown`, `width`, `height`). Changing it is not a board edit: it adds nothing to Undo, and older copies of the app ignore it.
- Picking layers works as in a design tool. A press takes the outermost layer inside its top-level frame: a whole screen, not the screenshot in it, so dragging anywhere on a screen moves the screen. A double-click goes one frame deeper (a second one reaches the image; on a selected text it edits the text), and once something inside a frame is selected, presses take layers at that depth. ⌘-click takes the layer under the pointer itself. Escape selects the parent frame, then nothing. The pointer outlines what a press would take (`pick` in `BoardEditor.tsx`).
- Several at once, as in Figma: a **drag on empty space** draws a box, and the layers it touches are selected (inside a frame's empty space, that frame's layers; outside every frame, the top-level ones); with **Shift** the box adds to what is selected. **Shift-click** adds a layer or takes it out. Dragging any selected layer moves them all (never a kept copy in an instance, nor a layer inside another selected one); the arrow keys move them all; Delete removes them all after asking; Escape clears them. The box is started natively on the editor, so the canvas never pans from it (`boxSelect` in `BoardEditor.tsx`). After a change whose control goes away (Remove, Save), focus returns to the board so ⌘Z still reaches it.
- Moving around: **Space and a drag** (or the middle button) pans the board from anywhere on it, and the trackpad or wheel scrolls it. On the canvas, a tile whose board runs past it takes Space-drag for its board (`usePanZoom` leaves the press to it); otherwise Space-drag pans the canvas, as everywhere on it. An empty frame still moves from anywhere on it; a frame with layers moves by its name above it.
- A press on the tile's empty space pans the canvas while the whole board is in view, and the board otherwise (the viewport then carries `data-no-pan`; `usePanZoom` leaves the wheel to a tile whose board runs past it). Frames, parts and notes carry `data-no-pan`, and the tile takes pastes and drops before the canvas's own image import (native listeners, as notes do).

**＋ Text** adds a text card. **Add media…** opens the local file chooser for images or videos. The board keeps a copy, so the original can move. Drag a node by its header, or focus the header and use the arrow keys. Shift moves it farther. Use **Fit** to see the whole board. Select an image to inspect it at actual size, or use the video’s playback and fullscreen controls.

Select a node and choose **Connections**. A second node’s header shows **Connect** or **Disconnect** according to whether the pair is already connected. Select the header to apply it. **Edit text** changes a node’s text or media caption. Deleting a node removes its incident connections. The library’s delete control removes the named board and its media copies after confirmation. Original files stay available.

## Project agent tools

`read_mind_board({})` lists the project’s boards. Supply `id` to read a board, or `session` to list available screenshots and recordings from a project session. The list supplies the session and media IDs for an artifact reference.

For example, call `upsert_mind_board` with the following arguments when these media files exist in the project.

```json
{
  "id": "playtest",
  "name": "Playtest review",
  "nodes": [
    { "id": "question", "text": "Where did the player pause?", "x": 32, "y": 96 },
    { "id": "screen", "text": "First encounter", "source": { "projectFile": "captures/encounter.png" } },
    { "id": "replay", "text": "Recorded playtest", "source": { "projectFile": "captures/playtest.webm" } }
  ],
  "connect": [
    { "from": "question", "to": "screen" },
    { "from": "screen", "to": "replay" }
  ]
}
```

Use stable lowercase IDs. New nodes without coordinates start on a deterministic grid. A batch saves atomically. Resending a node ID updates that node. Send only the fields you intend to change. For example, `{"id":"playtest","nodes":[{"id":"screen","text":"First encounter, annotated"}]}` keeps its position, original media, and connections.

A source accepts a confined project-relative file, a kept handoff attachment granted to the project (`{"attachment":"<kept path>"}`), a project-session artifact (`{"session":"<card id>","media":"<media id>"}`), or an existing asset ID on this board. Use `"source":null` to turn a media node into text. Edges are undirected, and the endpoints identify a pair. Use `disconnect` for specific pairs or `removeNodes` for node IDs.

Drawing, layout, saving, opening an agent-authored board, and media playback run locally. A provider may charge for the agent turn that chooses the content and calls the tool.

## Design sheets

A board can also hold a small design workspace: screenshots, the components of a screen laid out as a labelled sheet, and restyled alternatives beside the original. It is a local editor, not a Figma integration, and nothing in it calls a provider.

- **Frames.** **＋ Frame** adds a named frame. A node in a frame has `parent` set and its `x`/`y` measured from the frame's corner, so moving the frame moves what is in it. Frames nest (version 3, docs/design-mcp.md). Drag a part onto another frame (or off every frame) to move it there. Removing a frame removes everything in it.
- **Screenshots.** Paste (⌘V) or drop images and videos onto the board; with a frame selected, or when dropped on a frame, they go into it. **Add media…** does the same through the file chooser. Images keep their ratio when resized, and double-clicking one opens it at full size.
- **Parts cut from a screenshot.** In the full-size view, **Cut a part** and drag over the image. The named region goes into a "Parts of …" frame beside the screenshot, which is arranged after each cut. A region is pixels: it is labelled “region”, and a style variant copies it unchanged.
- **Components.** A node with `ui` is drawn locally from its description: `button`, `input`, `toggle`, `checkbox`, `chip`, `badge`, `card`, `list`, `tabs`, `heading`, `text`, `progress`, `avatar` or `toolbar`, with `label`, `detail`, `items`, `tone`, `state`, `value`, and `ref` naming the project file and element it comes from. Components come from the project's source or from a person's selection, never inferred from a flat screenshot.
- **Styles and variants.** A frame's `style` holds tokens (`canvas`, `surface`, `text`, `muted`, `accent`, `onAccent`, `border` as `#rrggbb`, `radius`, `font`, `density`, `shadow`); its components paint with them. **New style…** on a selected frame (or `variants` from an agent) copies the frame and its parts beside it with a preset (Graphite, Paper, Terminal or Candy) or explicit tokens. The source is untouched; each copy gets the id `<variant>-<source part>` and `from` naming its source.
- **Arranging.** **Arrange** (or `arrange: [{ "frame": "…", "columns": 2 }]`) lays a frame's parts out in reading order as a labelled grid and sizes the frame around them. Arrow keys move the selected node (Shift for 32), Alt with the arrows resizes it, and the corner handle resizes it with the pointer.
- **Undo.** **Undo** (⌘Z) takes back the latest saved change to the board, whether the owner or an agent made it. A node someone changed again since is left as it is. The board keeps the last 30 changes, and the media copies they name, in `<board>.history.json`.

An agent's saved changes appear in an open board as they land, with a one-line note of what changed. Boards with any of these fields save as version 2. Boards without them stay version 1, so an older copy of the app can still read them. A board the app cannot read is left out of the list rather than hiding the others.

### Agent tools for design sheets

`read_mind_board({"id": …})` returns the board with `outline` (each frame, its parts, their positions and sizes, and which parts are image regions), `files` (the path of each kept image, to look at it) and `undo`. `upsert_mind_board` takes the fields above in one atomic batch, applied in this order: removals, nodes, variants, arrangement, then connections. `undo_mind_board({"id": …})` takes back the latest change. Example, for “Put the Boards panel screenshot on a board, lay out its components, make a Paper version beside it and drop Cancel from that version”:

```json
{ "id": "boards-panel", "name": "Boards panel redesign",
  "nodes": [
    { "id": "source", "kind": "frame", "text": "Source · Boards panel screenshot", "x": 40, "y": 48 },
    { "id": "screenshot", "parent": "source", "text": "design/boards-panel.png", "source": { "projectFile": "design/boards-panel.png" }, "w": 420 },
    { "id": "components", "kind": "frame", "text": "Components", "x": 600, "y": 48 },
    { "id": "create", "parent": "components", "text": "Create", "ui": { "type": "button", "label": "Create", "tone": "secondary", "ref": "web/src/mindBoards/MindBoards.tsx" } },
    { "id": "cancel", "parent": "components", "text": "Cancel", "ui": { "type": "button", "label": "Cancel", "tone": "secondary", "ref": "web/src/mindBoards/MindBoards.tsx" } },
    { "id": "form-region", "parent": "components", "text": "New board form", "source": { "projectFile": "design/boards-panel.png" }, "crop": { "x": 0, "y": 0.16, "w": 1, "h": 0.33 }, "w": 300 }
  ],
  "arrange": [{ "frame": "source" }, { "frame": "components", "columns": 2 }] }
```

then `{"id":"boards-panel","variants":[{"from":"components","id":"paper","style":{"preset":"paper"}}]}` and `{"id":"boards-panel","removeNodes":["paper-cancel"],"arrange":[{"frame":"paper","columns":2}]}`. Repeating any of these is safe: an existing variant keeps its copies and the edits made to them, and only its name and style follow the request. `web/src/mindBoards/designBoard.browser.test.ts` runs this sequence through the registered MCP server against the open editor.

## Layers and the design MCP server

Boards also hold layers in the manner of a design tool (shapes, styled text, nested frames, auto
layout, components and instances, variables with modes, Code Connect, comments), and every work
session reaches them through the `canvas_design` MCP server with Figma's tool names. See
[design-mcp.md](design-mcp.md).
