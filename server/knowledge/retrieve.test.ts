import { describe, expect, it } from 'vitest';
import type { KnowledgeEntry } from '../../shared/knowledge.ts';
import { choose, MAX_MATCHED, MAX_PINNED, rank, terms } from './retrieve.ts';
import { SEEDS } from './seeds.ts';

const entry = (id: string, title: string, tags: string[], body: string, pinned = false): KnowledgeEntry =>
  ({ id, title, tags, body, pinned, author: 'owner', source: null, created: '2026-11-01', updated: '2026-11-01' });

describe('terms', () => {
  it('lowercases, drops stop words and numbers, and stems', () => {
    expect(terms('The installer Installs and INSTALLED it 42 times')).toEqual(['installer', 'install', 'install', 'time']);
  });
});

describe('rank', () => {
  const corpus = [
    entry('a', 'Database migrations need a backup', ['database'], 'Take a snapshot first.'),
    entry('b', 'Card hover timing', ['ui'], 'Borrow the timing of the database panel button.'),
    entry('c', 'Stripe webhooks', ['payments'], 'Forward them with the CLI.'),
  ];
  it('puts a title or tag match above a body match', () => {
    const r = rank(corpus, 'database migration');
    expect(r.map((s) => s.entry.id)).toEqual(['a', 'b']);
    expect(r[0]!.score).toBeGreaterThan(r[1]!.score * 2);
  });
  it('scores a rare word above a common one', () => {
    const words = [
      entry('x', 'Release notes', [], 'release release release'),
      entry('y', 'Release signing', [], 'notarize the release'),
      entry('z', 'Release tags', [], 'release'),
    ];
    expect(rank(words, 'notarize release')[0]!.entry.id).toBe('y');
  });
  it('leaves out entries with nothing in common, and answers nothing for an empty query', () => {
    expect(rank(corpus, 'voice').length).toBe(0);
    expect(rank(corpus, 'the and of')).toEqual([]);
  });
});

describe('choose', () => {
  it('always puts the pinned entries first, then the best matches over the threshold', () => {
    const picks = choose(SEEDS, 'Change the voice so the TTS speaks a little slower');
    const ids = picks.map((p) => p.entry.id);
    expect(ids.slice(0, 3)).toEqual(expect.arrayContaining(['install-only-from-main', 'no-side-accent-bars', 'do-not-stall-on-sign-off']));
    expect(picks.slice(0, 3).every((p) => p.pinned)).toBe(true);
    expect(ids[3]).toBe('never-pitch-shift-tts');
    expect(ids).not.toContain('to-look-at-needs-real-artifacts');
  });
  it('finds the screenshots lesson for a verification task', () => {
    const ids = choose(SEEDS, 'Verify the new panel and send screenshots of it').map((p) => p.entry.id);
    expect(ids).toContain('to-look-at-needs-real-artifacts');
    expect(ids).not.toContain('never-pitch-shift-tts');
  });
  it('caps the pinned and the matched entries', () => {
    const many = Array.from({ length: 20 }, (_, i) => entry(`e${i}`, `Deploy step ${i}`, ['deploy'], 'deploy', i < 8));
    const picks = choose(many, 'deploy');
    expect(picks.filter((p) => p.pinned)).toHaveLength(MAX_PINNED);
    expect(picks.filter((p) => !p.pinned)).toHaveLength(MAX_MATCHED);
  });
});
