# Agent Canvas

Agent Canvas puts your Claude Code and Codex sessions on one Mac board, grouped by project folder. See which sessions are working and which need an answer. Open a card to continue the conversation or approve a tool call.

**[Download Agent Canvas for Mac (DMG)](https://github.com/DavStep/agent-canvas/releases/download/v0.1.17/agent-canvas-macos-arm64.dmg)** · Apple silicon · macOS 13 or later

[![Trail Atlas board with one session asking a question and a map review waiting for Trail geometry. Open the six-second demo.](docs/media/trail-atlas-board.png)](docs/media/open-review.gif)

[Watch the six-second demo](docs/media/open-review.gif) · [Download the MP4](https://github.com/DavStep/agent-canvas/releases/download/v0.1.13/agent-canvas-trail-review.mp4). Open **Review trail markers** to see its assignment and the session it’s waiting for.

## Get started

1. Open the DMG and drag **Agent canvas** to Applications.
2. Sign in to one coding agent. For [Codex CLI](https://developers.openai.com/codex/cli/), run `codex login`. For [Claude Code](https://code.claude.com/docs/en/quickstart), run `claude` and enter `/login`. You can also [connect an ACP agent](docs/acp.md).
3. Open **Agent canvas** from Applications. Select an existing session card, or choose **New session** (⌘N), pick a provider and project folder, and send your first prompt.

The app uses an ad hoc signature and is unnotarized. If macOS blocks the first launch, see [Apple’s Open Anyway instructions](https://support.apple.com/en-us/102445). Local neural voices require macOS 14 or later. Find updates on [GitHub Releases](https://github.com/DavStep/agent-canvas/releases).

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
