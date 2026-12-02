# Agent Canvas

Agent Canvas puts your Claude Code and Codex sessions on one Mac board, grouped by project folder. See which sessions are working and which need an answer. Open a card to continue the conversation or approve a tool call.

**[Get Agent Canvas for Mac — latest release](https://github.com/DavStep/agent-canvas/releases/latest)** · Apple silicon · macOS 13 or later

[![Trail Atlas board with one session asking a question and a map review waiting for Trail geometry. Open the six-second demo.](docs/media/trail-atlas-board.png)](docs/media/open-review.gif)

[Watch the six-second demo](docs/media/open-review.gif) · [Download the MP4](https://github.com/DavStep/agent-canvas/releases/download/v0.1.13/agent-canvas-trail-review.mp4). Open **Review trail markers** to see its assignment and the session it’s waiting for.

## Get started

1. Open the latest release above. If there’s a Mac disk image, open it and drag **Agent canvas** to Applications. For releases without a disk image, use the source install below.
2. Sign in to one coding agent. For [Codex CLI](https://developers.openai.com/codex/cli/), run `codex login`. For [Claude Code](https://code.claude.com/docs/en/quickstart), run `claude` and enter `/login`. You can also [connect an ACP agent](docs/acp.md).
3. Open **Agent canvas** from Applications. Select an existing session card, or choose **New session** (⌘N), pick a provider and project folder, and send your first prompt.

<details>
<summary>Install from source</summary>

Install Git, the Xcode Command Line Tools and Node.js 24 or later on your Apple silicon Mac. Then run these commands in Terminal.

```sh
git clone https://github.com/DavStep/agent-canvas.git
cd agent-canvas
npm ci
npm run install-app
```

This builds the unsigned app from the main checkout and copies it to Applications.

</details>

[How session dependencies work](docs/links.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE) · [Third-party credits](NOTICE)
