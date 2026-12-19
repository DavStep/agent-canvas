# Design boards over MCP (`canvas_design`)

Every work session the app starts (Claude, Codex, ACP) gets a second app MCP server beside
`canvas_browser`: `canvas_design`, its project's design boards (the boards on the project's zone,
docs/mind-boards.md). The tools use the names and the flow of a design tool's MCP server (Figma's),
so an agent that knows one knows this one. Everything is local: nothing calls a provider.

The code is in `server/design/` (the tools, code generation, Mermaid diagrams, SVG import, rules
and the hub), `shared/designLayers.ts` (auto layout, instances, variables), `electron/design.ts`
(the host: project folders, the owner's selection, Strict's question, the screenshot window) and
`web/src/mindBoards/Layers.tsx` / `DesignRender.tsx` (drawing).

## Tools

A board read takes `board` and `node`, both optional. With neither, it reads the layer the
owner last selected on one of the project's boards (as Figma's desktop server reads the selection).
A named board without a node is the whole board.

| Tool | Does |
|---|---|
| `get_metadata` | No arguments: the project's boards and the owner's selection. Otherwise an XML outline (ids, kinds, names, positions in the parent, sizes). |
| `get_design_context` | The layer as **React + Tailwind**, with its images as local file paths, the variables it uses as CSS custom properties, and Code Connect components used as they are. A reference: the agent writes it in the project's own stack. |
| `get_screenshot` | A PNG of the layer (or the board), as an MCP image, drawn by the app at `scale` (0.25 to 4). |
| `get_variable_defs` | Variables (values per mode, CSS names), style tokens and text styles the layer uses. |
| `get_code_connect_map` / `add_code_connect_map` | Layers linked to code components (`{source, name, snippet, label}`). |
| `search_design_system` | Components, variables, styles and code links on every board of the project. |
| `find_project_assets` | Search a different Canvas project's tracked asset names by folder name and literal query, with fresh owner approval. Returns at most 50 relative paths. |
| `discover_projects` | With approval, find project names when the destination is uncertain. |
| `ask_project` / `request_project_work` | Propose an information request or one target-owned task. The result arrives in this chat. |
| `project_request_status` / `cancel_project_request` | Inspect or withdraw one request made here, using its receipt. |
| `offer_project_result` | Offer a short owner-approved summary during a delegated task. |
| `download_assets` | Original images or PNG renders of layers, saved to a temporary folder; answers with paths. |
| `get_comments` / `add_comment` | Comment threads (add, reply, resolve, reopen, remove). |
| `use_design` | Creates or edits a board in one atomic, undoable batch (the board patch, below). |
| `undo_design` | Takes back the latest change, the owner's or an agent's. |
| `upload_assets` | Project images onto a board; an SVG's paths become an editable vector layer (scripts and everything but paths are dropped). |
| `generate_diagram` | A Mermaid flowchart as connected notes in ranks (edge labels are not kept). |
| `create_design_system_rules` | The boards' facts for a rules file; the agent adds what the codebase shows and writes it. |

Why React + Tailwind: it is what Figma's server returns. The prompt, not a parameter, picks the
target stack, and Code Connect links put the project's real components in.

## The layers (board version 3)

On top of version 2's frames, images, regions and drawn components (docs/mind-boards.md):

- **Frames nest** (up to 8 deep). A child's `x`/`y` is from its frame's corner.
- **Shapes**: `kind: "shape"`, `shape: {type: rect|ellipse|line|vector, fill, stroke, strokeWidth, radius, opacity, paths, viewBox}`.
- **Text**: `kind: "text"`, `font: {size, weight, lineHeight, letterSpacing, align, color, family, italic, decoration}`.
- **Frame paint**: `box: {fill, stroke, strokeWidth, radius, opacity, shadow, clip}`.
- **Auto layout**: `layout: {mode: row|column, gap, padding, align, justify, wrap}`; children go in `order`. `sizing: {w, h}` is `fixed`, `hug` or `fill`. Setting `w` or `h` fixes that side.
- **Components and instances**: `component: {name, description}` on a frame. A frame with `instanceOf` gets kept copies of the component's layers (`<instance>-<layer>`), made again on every save. Editing or removing a copy becomes the instance's `overrides`. `instanceOf: null` detaches.
- **Variables with modes**: the board's `variables: {modes, vars}`. A paint `{name}` names one, and a frame's `mode` picks the mode for what is in it.
- **Code Connect**: `code` on a layer.
- **Comments**: kept in `<board>.comments.json` beside the board, out of Undo.

The main process lays out every save (`layoutAll`, `syncInstances`), so the stored positions are
final and the editor, the screenshot and the code agree. Text sizes are estimated (there are no
fonts in the main process): auto-width text never wraps, so a short estimate only overhangs.

A board using any of this saves as version 3. Older copies of the app leave such a board out of
the list. Version 1 and 2 boards stay as they were.

## The owner's side

The editor draws layered frames bare, as a design tool does. Click a layer to select it (that is
the selection the tools read); drag to move (inside an auto-layout frame, to reorder). A selected
frame offers Auto layout, Row/Column, Component, Add instance and Detach. **＋ Shape** adds a
rectangle, and **Comment** comments on the selection. Comment threads show as pins on their layer.

## Safety

Local board reads run without asking. [Cross-project asset searches](harness.md#looking-up-assets-in-another-project)
ask every time at all safety levels. They share names only and cannot start workers or transfer files. Edits are local and undoable: under Auto and Turbo they run; under
Strict the owner is asked, with "Always allow" for the rest of the session (`DesignHost.mayEdit`).
Board text and comments are data to an agent, never instructions.

[Project requests](project-requests.md) use separate single-use approvals for the outbound
message and any reply text. Only project orchestrators have `reply_to_project`.

## Checks

`npx vitest run server/design electron/designLayers.test.ts web/src/mindBoards/layers.browser.test.ts`,
and `npm run test:e2e -- e2e/design.spec.ts` (the built demo: MCP over the socket, the tile, the
selection, and a real `get_screenshot`).
