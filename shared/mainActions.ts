import type { ChatItem } from './chat.ts';

// Request intent is evaluated from the original title, never from changing commentary
// ("checking Discord" during a release must not create another operation).
const launch = /^(?:start|run|rerun|re-run|trigger|dispatch|launch|kick off|retry)\s+(?:(?:the|our|a)\s+)?/i;
const pipeline = /^(?:github\s+(?:actions?\b|ci[\s/-]*cd\b|ci\b|(?:[\w.-]+\s+){0,3}(?:pipeline|workflow)\b)|ci(?:[\s/-]*cd)?\b|(?:build|release|deployment) pipeline\b)/i;
const posting = /^(?:(?:the|our)\s+)?discord\s+(?:post(?:ing)?|announcement|publishing)(?:[.!?]|$|\s+(?:for|to|in|on|now)\b)/i;
const destination = /^(?:post|send|publish|announce|share)\s+(?:(?:[^.!?;]+?)\s+)?(?:on|to|in|via)\s+(?:(?:the|our)\s+)?discord\b/i;
const release = /^(?:(?:deploy|redeploy|roll out)\b|(?:cut|ship|publish|release)\s+(?:(?:a|an|the|our|this|new|latest|signed|next)\s+)*(?:release|candidate|update|build|app|version|patch|hotfix|v?\d+)\b(?!\s+(?:notes?|scripts?|buttons?|pickers?|checklists?)\b))/i;
// A direct release proposal can name only the new semantic version.
const versionRequest = /^(?:(?:maybe we|let['’]s|can we)\s+(?:do|ship|release)|(?:ship|release))\s+v?\d+\.\d+\.\d+\b/i;
const gathering = /^(?:gather|collect)\s+(?:(?:the|our|player|user|release|build|community)\s+)*(?:feedback|release inputs|evidence|metrics|survey responses|release notes)\b/i;

export function isMainActionTitle(title: string) {
  const ask = title.trim().replace(/^(?:(?:could|can|would) you\s+)?(?:please\s+)?/i, '');
  const target = launch.exec(ask);
  if (target) {
    const object = ask.slice(target[0].length);
    return pipeline.test(object) || posting.test(object) || /^(?:deploy(?:ment)?|rollout|release)(?:$|[.!?]|\s+(?:of|for|to|now)\b)/i.test(object);
  }
  return destination.test(ask) || release.test(ask) || versionRequest.test(ask) || gathering.test(ask);
}

export const mainActionLabels = { ci: 'Run GitHub CI/CD', discord: 'Post to Discord', release: 'Publish release' } as const;
export type MainAction = keyof typeof mainActionLabels;

// Use tool identity or the literal command being executed. Arguments, output and
// commentary can quote a command; they must never promote a read or a draft.
export function recordedMainAction(item: Extract<ChatItem, {kind: 'tool'}>): MainAction | undefined {
  if (item.tool === 'command') {
    if (/\s(?:--help|-h|--dry-run)(?:\s|$)/.test(item.target)) return;
    if (/^gh\s+(?:workflow\s+run|run\s+rerun)\s+[^\s-]/.test(item.target)) return 'ci';
    if (/^gh\s+release\s+create\s+[^\s-]/.test(item.target) && !/\s(?:--draft|-d)\b/.test(item.target)) return 'release';
  }
  if (item.tool !== 'mcp') return;
  const name = item.name.toLowerCase().replace(/^mcp__/, '').replaceAll('__', '/')
    .replace(/^codex_apps\/(github|discord)_/, '$1/');
  if (/^(?:codex_apps\/)?github\/(?:github_)?(?:run_workflow|dispatch_workflow|create_workflow_dispatch|rerun_workflow_run|rerun_workflow_job|rerun_failed_workflow_run_jobs)$/.test(name)) return 'ci';
  if (/^(?:codex_apps\/)?discord\/(?:discord_)?(?:send_message|create_message|send_channel_message|post_message)$/.test(name)) return 'discord';
}
