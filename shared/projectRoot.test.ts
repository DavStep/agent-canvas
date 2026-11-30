import { describe, expect, it } from 'vitest';
import { inAgentCanvas, outsideAgentCanvas, projectRoot, sessionFolder } from './projectRoot.ts';

describe('projectRoot', () => {
  it("cuts a project's .agent-canvas folder, and anything under it, back to the project", () => {
    expect(projectRoot('/work/game/.agent-canvas/knowledge')).toBe('/work/game');
    expect(projectRoot('/work/game/.agent-canvas')).toBe('/work/game');
    expect(projectRoot('/work/game/.agent-canvas/workflows/drafts/')).toBe('/work/game');
  });

  it('keeps a folder whose name only starts like .agent-canvas', () => {
    expect(projectRoot('/work/game/.agent-canvas-old/knowledge')).toBe('/work/game/.agent-canvas-old/knowledge');
    expect(inAgentCanvas('/work/.agent-canvas-old')).toBe(false);
    expect(inAgentCanvas('/work/.agent-canvas/knowledge')).toBe(true);
  });

  it('puts a subfolder of a known project in that project, the longest root winning', () => {
    expect(projectRoot('/work/game/src/campaign/reference', ['/work/game'])).toBe('/work/game');
    expect(projectRoot('/work/game/src', ['/work', '/work/game'])).toBe('/work/game');
    expect(projectRoot('/work/game', ['/work/game/'])).toBe('/work/game');
  });

  it('does not take a sibling whose name starts like the root', () => {
    expect(projectRoot('/work/game-two/src', ['/work/game'])).toBe('/work/game-two/src');
  });

  it("keeps a worktree as its own checkout of the project, cut to the worktree's root", () => {
    expect(projectRoot('/work/game/.claude/worktrees/fix-a', ['/work/game'])).toBe('/work/game/.claude/worktrees/fix-a');
    expect(projectRoot('/work/game/.claude/worktrees/fix-a/src/ui', ['/work/game'])).toBe('/work/game/.claude/worktrees/fix-a');
    expect(projectRoot('/work/game/.claude/worktrees/fix-a/.agent-canvas/knowledge')).toBe('/work/game/.claude/worktrees/fix-a');
  });

  it('leaves an unknown folder, an empty one and the filesystem root alone', () => {
    expect(projectRoot('/elsewhere/tool', ['/work/game'])).toBe('/elsewhere/tool');
    expect(projectRoot('', ['/work/game'])).toBe('');
    expect(projectRoot('/anything/below', ['/'])).toBe('/anything/below');
    expect(outsideAgentCanvas('/.agent-canvas/x')).toBe('/.agent-canvas/x');
  });

  it('a root given inside .agent-canvas stands for its project', () => {
    expect(projectRoot('/work/game/src', ['/work/game/.agent-canvas/knowledge'])).toBe('/work/game');
  });
});

describe('sessionFolder', () => {
  it('is the folder the session started in, wherever its shell stepped since', () => {
    expect(sessionFolder('/work/game', '/work/game/.agent-canvas/knowledge')).toBe('/work/game');
    expect(sessionFolder('/work/game', '/work/game/src/campaign')).toBe('/work/game');
    expect(sessionFolder('/work/game', '/elsewhere')).toBe('/work/game');
    expect(sessionFolder('/work/game', '')).toBe('/work/game');
  });

  it('is the worktree a session moved into', () => {
    expect(sessionFolder('/work/game', '/work/game/.claude/worktrees/fix-a/src')).toBe('/work/game/.claude/worktrees/fix-a');
    expect(sessionFolder('/work/game/.claude/worktrees/fix-a', '/work/game/.claude/worktrees/fix-a/.agent-canvas/knowledge')).toBe('/work/game/.claude/worktrees/fix-a');
  });

  it('with no start folder known, the current one outside .agent-canvas', () => {
    expect(sessionFolder('', '/work/game/.agent-canvas/knowledge')).toBe('/work/game');
    expect(sessionFolder('', '/work/game/src')).toBe('/work/game/src');
    expect(sessionFolder('/work/game/.agent-canvas', '/work/game/src')).toBe('/work/game');
  });
});
