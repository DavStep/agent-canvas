// What a project orchestrator is told about evidence, so the workers it briefs save their
// screenshots and recordings where the app shows them (AGENTS.md, "Artifacts"). One paragraph,
// appended to its prompt (server/agent/project.ts).
export const ARTIFACTS_BRIEF = [
  'Evidence: when a task should be checked by looking (a UI change, an install, a test run worth showing), tell the worker in its prompt to save its screenshots and recordings in its own artifacts folder,',
  '"$AGENT_CANVAS_ARTIFACTS/<its session id>/" (Claude Code: "$AGENT_CANVAS_ARTIFACTS/$CLAUDE_CODE_SESSION_ID/"), or, when it does not know its id, in "$AGENT_CANVAS_ARTIFACTS/inbox/<a short name>/" and to name that folder in its answer.',
  'Never inside the repository. A walkthrough.json there ({"title", "summary", "version", "checks": [{"label", "status": "pass" | "fail" | "skip", "detail"}], "media": [{"file", "caption"}]}) appears in the conversation. Link the exact media paths in the answer. A manifest or media entry can name its producing transcript item with itemId. For visual choices in a Question paragraph, link each original in its own option or use its exact option label as the image caption in that turn. For a provider request, bind a media entry to the real provider question with option: {requestId, questionId, label}. The owner can inspect and comment on the originals.',
  'For a downloadable file, save the real file in the session artifacts folder and link its expanded absolute path in the reply, e.g. [Download report](</absolute/path/report.zip>). Use a unique inbox folder only if the session ID is unknown. Inbox files expire after 14 days.',
].join(' ');
