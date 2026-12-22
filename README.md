# Agent Canvas

Run Claude Code and Codex side by side on your Mac. See what’s running in each project, answer questions and review changes from one board.

**[Download for Mac](https://github.com/DavStep/agent-canvas/releases/download/v0.4.24/agent-canvas-macos-arm64.dmg)** · Apple silicon · macOS 13+ · [Latest release](https://github.com/DavStep/agent-canvas/releases/latest)

<picture>
  <source media="(max-width: 700px)" srcset="docs/media/trail-atlas-cards.png">
  <img src="docs/media/trail-atlas-board.png" alt="Trail Atlas board showing a project plan, a question about offline maps, completed trail search and running map tile tests.">
</picture>

*In this sample project, Codex asks how much of the map to save while Claude tests the tile cache.*

## Get started

1. Open the downloaded DMG and drag **Agent canvas** to Applications.
2. Sign in to one agent. For [Codex CLI](https://developers.openai.com/codex/cli/), run `codex login`. For [Claude Code](https://code.claude.com/docs/en/quickstart), run `claude` and enter `/login`. You can also [connect an ACP agent](docs/acp.md).
3. Open **Agent canvas**. Select an existing session or press **⌘N** to choose an agent and project folder for a new chat.

The app isn’t notarized. If macOS blocks the first launch, see [Apple’s guide to opening apps safely](https://support.apple.com/en-us/102445).

<details>
<summary>Build from source</summary>

Install Git, the Xcode Command Line Tools and Node.js 24 or later. Run these commands in Terminal to build from `dev` and install the app in Applications.

```sh
git clone --branch dev https://github.com/DavStep/agent-canvas.git
cd agent-canvas
npm ci
npm run install-app
```

</details>

## Follow a task from plan to review

- Ask the project **Orchestrator** to split a task into steps. Select a linked step to open its chat.
- [Link sessions](docs/links.md) to start a review when implementation finishes, or save a sequence as a [reusable workflow](docs/workflows.md).
- Open a linked board to follow related chats together. **Back** returns to your previous view.
- [Ask another project](docs/project-requests.md) a question or request work. Review the destination and message before sending.
- Open a card to answer a question or approve a tool call. When the session finishes, expand **Process** to inspect edits and commands.

<p align="center">
  <img src="docs/media/trail-search-chat.png" width="508" alt="Claude’s finished Trail search chat with Process expanded to show the TrailIndex.swift edit and swift test command."><br>
  <em>Trail search passed all 12 tests.</em>
</p>

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE) · [Third-party credits](NOTICE)
