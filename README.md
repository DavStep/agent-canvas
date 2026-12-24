# Agent Canvas

Run Claude Code and Codex on one Mac board, with the app they’re building open beside them.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/moonwake-board.png">
  <img src="docs/media/moonwake-preview.gif" width="720" alt="A small sailing game running on the Agent Canvas board. A click on Set sail sends the boat across a moonlit bay, trailing lanterns, while four agent cards and an orchestrator show Working.">
</picture>

*Moonwake is a sample game I use for demos. You can play it, but the agent activity around it is simulated.*

**[Download v0.4.24 for Mac](https://github.com/DavStep/agent-canvas/releases/download/v0.4.24/agent-canvas-macos-arm64.dmg)** · Apple silicon · macOS 13+ · [All releases](https://github.com/DavStep/agent-canvas/releases)

## What it’s like to use

Say you’re making a little sailing game. You ask the project’s **Orchestrator** for a moonlit crossing, and it splits the work into a plan: draw the islands, animate the tide, light the lanterns. Each step links to the chat doing it.

Press play in the project header and the game opens on the board. You can sail around while the agents keep working. When one gets stuck on a decision, its card turns amber. Open it, pick “Warm gold” and it carries on.

<img src="docs/media/moonwake-question.png" width="655" alt="A plan with one of three steps done. The Light the lanterns step has an amber mark, and its card beside the plan says Question. Animate the tide is still working.">

*The same sample project, with one agent waiting for an answer.*

I’m building Agent Canvas in the open, and I use it to work on Agent Canvas. It’s free and MIT licensed. It changes often, so expect some rough edges. If something breaks or feels awkward, [open an issue](https://github.com/DavStep/agent-canvas/issues).

## Get started

1. Open the downloaded DMG and drag **Agent canvas** to Applications.
2. Sign in to at least one agent. For [Codex CLI](https://developers.openai.com/codex/cli/), run `codex login`. For [Claude Code](https://code.claude.com/docs/en/quickstart), run `claude` and enter `/login`. You can also [connect an ACP agent](docs/acp.md).
3. Open **Agent canvas**. Select an existing session or press **⌘N** to choose an agent and project folder for a new chat.

The app isn’t notarized. If macOS blocks the first launch, see [Apple’s guide to opening apps safely](https://support.apple.com/en-us/102445).

The images above come from the `dev` branch, which is ahead of the download. The green count above the project, for example, isn’t in v0.4.24. The [changelog](CHANGELOG.md) lists what has changed since.

<details>
<summary>Build the current version from source</summary>

Install Git, the Xcode Command Line Tools and Node.js 24 or later. Run these commands in Terminal to build from `dev` and install the app in Applications.

```sh
git clone --branch dev https://github.com/DavStep/agent-canvas.git
cd agent-canvas
npm ci
npm run install-app
```

</details>

## What agents can do

New chats start in **Auto** unless you change the default in Settings. **Strict** runs shell commands in a sandbox and asks more often. Only you can enable **Full access**, which skips routine approvals for commands and edits. Sending work to another project still needs your approval. The [permissions guide](docs/safety.md) covers the differences between agents and what the sandbox doesn’t reach.

The play button runs your project’s own command with your user permissions, like running it in Terminal.

## More to try

- [Run a project](docs/project-run.md) on the board, at phone, tablet or desktop size.
- [Link sessions](docs/links.md) so a review starts when the implementation finishes, or save the sequence as a [workflow](docs/workflows.md).
- [Ask another project](docs/project-requests.md) a question. You approve the destination and message before it’s sent.

[Contributing](CONTRIBUTING.md) · [Report a vulnerability](SECURITY.md) · [MIT license](LICENSE) · [Third-party credits](NOTICE)
