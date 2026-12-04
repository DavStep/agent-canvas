# Project mind boards

Open a project zone’s **Files** button, choose **Boards**, then **New board**. Give it a name and select **Create**. Reopen it from the same list. A board saves in local app data and belongs to the project, including its linked Git worktrees.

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
