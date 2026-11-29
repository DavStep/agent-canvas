// What a project orchestrator is told about evidence, so the workers it briefs save their
// screenshots and recordings where the app shows them (AGENTS.md, "Artifacts"). One paragraph,
// appended to its prompt (server/agent/project.ts).
export const ARTIFACTS_BRIEF = [
  'Evidence: when a task should be checked by looking (a UI change, an install, a test run worth showing), tell the worker in its prompt to save its screenshots and recordings in its own artifacts folder,',
  '"$AGENT_CANVAS_ARTIFACTS/<its session id>/" (Claude Code: "$AGENT_CANVAS_ARTIFACTS/$CLAUDE_CODE_SESSION_ID/"), or, when it does not know its id, in "$AGENT_CANVAS_ARTIFACTS/inbox/<a short name>/" and to name that folder in its answer.',
  'Never inside the repository. A walkthrough.json there ({"title", "summary", "version", "checks": [{"label", "status": "pass" | "fail" | "skip", "detail"}], "media": [{"file", "caption"}]}) becomes the session\'s Walkthrough on its card and in its chat; the owner can comment on it, and the comments arrive as messages to the worker.',
].join(' ');
