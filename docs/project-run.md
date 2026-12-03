# Project Run

Use the play button beside the session count in a folder zone. With one target it launches directly. Right-click the play button or press Down Arrow while it has focus to open targets and setup. Setup is also available in the single target’s result. With several targets the play button opens the list and puts the project's default first. The same controls appear in an empty folder zone. A small green dot on the play icon means a project process is running or an existing project server is attached. Each result opens below the header. Hide closes the result panel. Select a running target again to focus it.

Choose **Edit run setup** to edit `.agent-canvas/run.json` inside the zone. The editor can insert sample targets. The file uses ordinary JSON beside the project's knowledge and workflows.

```json
{
  "default": "local",
  "targets": {
    "local": { "name": "Local", "type": "web", "command": "npm run dev", "cwd": "frontend", "url": "http://localhost:5173" },
    "staging": { "name": "Staging", "type": "url", "url": "https://staging.example.invalid" },
    "check": { "name": "Check", "type": "terminal", "command": "npm test" },
    "test": null
  }
}
```

- **web** starts a foreground command and opens its loopback web UI. Omit `url` to use the first HTTP loopback address with a port printed by the process. Output stays accessible in the result. A configured address retries briefly during startup.
- **url** opens the given HTTP(S) address in the board preview. An environment target performs ordinary browser navigation. It has no deploy command or process controls.
- **terminal** starts a foreground command and displays stdout, stderr and exit status. Both command types accept a project-relative `cwd`, defaulting to the project folder. Stop and Restart operate on the process group Canvas created. Retry starts a failed command again. Canvas stops its Run processes when it quits.

When a target has a configured preview URL or a literal port in its command or package script, Run checks for a listener before launch. Plain Vite dev and preview commands also have known default ports when the project has no Vite config. For a port computed by a custom script or framework config, set the web target’s `url` to enable the preflight check.

A listener identified with the project shows **Attached** in the preview header. **Run details and actions** shows the configured command, working directory and preview URL, and opens run setup. Stop and Restart are available only for processes Canvas started. For another or unidentified listener, **Open anyway** opens its page, **Show details** shows the available working directory, and **Run on another port** starts a configurable command on a temporary port. Strict-port targets keep their requested port. If a command loses the race to bind, Run inspects the listener again.

Discovery reads the project root on initial display and on relevant file changes. It considers the package scripts `dev`, `start`, `serve`, `preview` and `test`, using the declared package manager or the npm, pnpm, Yarn or Bun lockfile. Without package-manager evidence it uses npm. For a project without a recognized start script it also looks for `dev.sh`, `server.js` and `server.mjs`. Explicit URL evidence includes an absolute package homepage and literal `LOCAL_URL`, `STAGING_URL` and `PRODUCTION_URL` entries in `.env.example`.

Each inferred target has a stable ID shown in Edit. Define that ID to replace the suggestion, or set its value to `null` to keep it hidden. Removing an override restores discovery for that ID. Discovery never writes the file. The editor checks for intervening hand edits before saving.

Run and Save require a trusted click or keyboard activation on the corresponding control in the owner's canvas. The main process checks the board folder and reads the current target from disk. A changed setup invalidates a pending launch. There is no agent tool for Run or Save. Like a package script, a configured command executes local project code with the owner's process permissions. Use foreground commands that serve their UI or write to stdout.

### Preview devices and placement

Run starts mobile projects at 390 × 844 CSS pixels and desktop pages at 1280 × 800. It reads mobile framework evidence from the project manifest or configuration, then checks the loaded page’s viewport declaration and prominent portrait content. Set `"device": "phone"`, `"tablet"`, `"desktop"` or `"fit"` on a web or URL target to choose its initial shape.

In the toolbar, **Phone**, **Tablet** and **Desktop** lock the logical viewport while the resize control scales its frame. **Automatic** starts at the detected shape and lets the page reflow on resize. **Fit** uses the available frame as the responsive viewport. Drag **Resize preview** at the right of the toolbar, or focus it and use the arrow keys. Device choice, rotation, zoom and size are remembered per project and target on this Mac. **100%** shows the page at its logical size with scrollbars when needed.

Drag the header to a zone slot, empty board or either window edge. The dock button opens the right side panel and returns it to the project zone. Moving the preview preserves its live page. Scroll and click inside the page normally. Escape returns focus to Canvas. Hidden and distant previews suspend while their project servers continue running.
