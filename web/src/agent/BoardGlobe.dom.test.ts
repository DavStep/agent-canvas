// @vitest-environment jsdom
// The board's globe on a page: it turns without React being told (no commit while it turns), every
// globe shares one observer and one frame loop, it stops out of view and in a hidden window, and
// at rest its canvas is put on whole device pixels. The page here is jsdom with a stand-in for the
// 2D canvas; the drawing itself is boardGlobes.test.ts's.
import { act, createElement, Profiler } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrchestratorCard } from '../components/OrchestratorCard.tsx';
import { RequestGlobes } from './RequestGlobes.tsx';
import { BoardGlobe } from './BoardGlobe.tsx';
import { boardField, boardScale, SETTLE_MS } from './boardGlobes.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeIntersectionObserver {
  static all: FakeIntersectionObserver[] = [];
  targets = new Set<Element>();
  constructor(private readonly report: (entries: { target: Element; isIntersecting: boolean }[]) => void) { FakeIntersectionObserver.all.push(this); }
  observe(el: Element) { this.targets.add(el); }
  unobserve(el: Element) { this.targets.delete(el); }
  disconnect() { this.targets.clear(); }
  show(isIntersecting: boolean) { this.report([...this.targets].map((target) => ({ target, isIntersecting }))); }
}

const draws = new WeakMap<object, number>();
const drawn = (canvas: Element) => draws.get(canvas) ?? 0;
const context = (canvas: object) => ({
  globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '',
  clearRect() {}, beginPath() {}, rect() {}, arc() {}, fill() {}, fillRect() {},
  drawImage() { draws.set(canvas, (draws.get(canvas) ?? 0) + 1); },
  createRadialGradient: () => ({ addColorStop() {} }),
});

let host: HTMLElement;
let root: Root;
let commits = 0;
let frames: ReturnType<typeof vi.spyOn>;
let visibility: DocumentVisibilityState = 'visible';

function mount(count: number) {
  const globes = Array.from({ length: count }, (_, i) =>
    createElement('span', { key: i, className: 'orchestrator-globe', style: { position: 'relative', width: 58, height: 58 } }, createElement(BoardGlobe)));
  act(() => {
    root.render(createElement(Profiler, { id: 'board', onRender: () => { commits++; } },
      createElement('div', { className: 'app' }, createElement('div', { className: 'board' }, globes))));
  });
  return [...host.querySelectorAll<HTMLCanvasElement>('canvas.board-globe')];
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  FakeIntersectionObserver.all = [];
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) { return context(this) as unknown as CanvasRenderingContext2D; } as never);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  frames = vi.spyOn(window, 'requestAnimationFrame');
  boardScale(1);
  commits = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('BoardGlobe', () => {
  it('turns with no React commit, one observer and one frame loop for every globe', () => {
    const canvases = mount(12);
    expect(canvases.length).toBe(12);
    // Each has its picture from the moment it is mounted.
    expect(canvases.every((c) => drawn(c) === 1)).toBe(true);
    const mounted = commits;
    frames.mockClear();
    vi.advanceTimersByTime(3000);
    // It turned: about 12 new pictures a second on every canvas.
    for (const c of canvases) expect(drawn(c)).toBeGreaterThan(25);
    // React heard nothing of it.
    expect(commits).toBe(mounted);
    // One observer for all of them, and one loop: about 12 frames a second in all, not for each.
    expect(FakeIntersectionObserver.all.length).toBe(1);
    expect(FakeIntersectionObserver.all[0]!.targets.size).toBe(12);
    expect(frames.mock.calls.length).toBeLessThan(3 * 12 + 6);
    expect(boardField().size).toBe(12);
    expect(boardField().kept).toBe(1);
  });

  it('turns the 22px request moons on the shared clock while their badges stay in place', () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(22);
    const tasks = ['first', 'second'].map(id => ({ id, thread: id, label: id, at: 1, status: 'waiting' as const }));
    act(() => root.render(createElement(Profiler, { id: 'moons', onRender: () => { commits++; } },
      createElement(RequestGlobes, { requests: tasks, onPick() {} }))));
    const canvases = [...host.querySelectorAll<HTMLCanvasElement>('.request-planet canvas')];
    const badge = host.querySelector('.request-moon > .request-mark');
    expect(canvases.map(c => c.width)).toEqual([22, 22]);
    const mounted = commits;
    const angle = boardField().angle;
    const pose = () => host.querySelector<HTMLElement>('.request-moon')!.style.getPropertyValue('--moon-pose');
    const launch = pose();
    vi.advanceTimersByTime(3000);
    expect(pose()).not.toBe(launch);
    expect(boardField().angle).toBeGreaterThan(angle);
    expect(canvases.every(c => drawn(c) > 25)).toBe(true);
    expect(boardField().kept).toBe(1);
    expect(commits).toBe(mounted);
    expect(badge?.textContent).toBe('!');
    expect(host.querySelector('.request-mark')).toBe(badge);
    act(() => FakeIntersectionObserver.all[0]!.show(false));
    vi.advanceTimersByTime(200);
    const parked = pose();
    vi.advanceTimersByTime(5000);
    expect(pose()).toBe(parked);
    expect(vi.getTimerCount()).toBe(0);
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    act(() => FakeIntersectionObserver.all[0]!.show(true));
    vi.advanceTimersByTime(3000);
    expect(pose()).toBe(parked);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops out of view and in a hidden window, and asks for nothing while stopped', () => {
    const canvases = mount(3);
    vi.advanceTimersByTime(1000);
    act(() => FakeIntersectionObserver.all[0]!.show(false));
    vi.advanceTimersByTime(200);
    const hidden = canvases.map(drawn);
    vi.advanceTimersByTime(5000);
    expect(canvases.map(drawn)).toEqual(hidden);
    expect(vi.getTimerCount()).toBe(0);
    act(() => FakeIntersectionObserver.all[0]!.show(true));
    vi.advanceTimersByTime(1000);
    expect(drawn(canvases[0]!)).toBeGreaterThan(hidden[0]! + 8);
    // The window is minimised, or another covers it.
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    const minimised = canvases.map(drawn);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(canvases.map(drawn)).toEqual(minimised);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(1000);
    expect(drawn(canvases[0]!)).toBeGreaterThan(minimised[0]! + 8);
    // Another app has the keyboard: it holds its frame, as the corner globe does.
    vi.mocked(document.hasFocus).mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(200);
    const blurred = canvases.map(drawn);
    vi.advanceTimersByTime(5000);
    expect(canvases.map(drawn)).toEqual(blurred);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('holds one still frame with reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {} }));
    const canvases = mount(2);
    vi.advanceTimersByTime(5000);
    expect(canvases.map(drawn)).toEqual([1, 1]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('takes the picture for its size on the screen when the board is zoomed, in the same box', () => {
    const [canvas] = mount(1);
    const box = canvas!.parentElement!;
    Object.defineProperty(box, 'clientWidth', { configurable: true, value: 58 });
    expect(canvas!.width).toBe(58);
    boardScale(0.5);
    vi.advanceTimersByTime(SETTLE_MS + 600);
    expect(canvas!.width).toBe(29);
    boardScale(2);
    vi.advanceTimersByTime(SETTLE_MS + 600);
    expect(canvas!.width).toBe(116);
    // The canvas's box is CSS's: nothing it does moves the layout.
    expect(box.style.width).toBe('58px');
    expect(commits).toBe(1);
  });

  it('puts the canvas on whole device pixels once the view rests', () => {
    const [canvas] = mount(1);
    const box = canvas!.parentElement!;
    Object.defineProperty(box, 'offsetWidth', { configurable: true, value: 58 });
    box.getBoundingClientRect = () => ({ left: 100.3, top: 50.2, width: 58, height: 58, right: 158.3, bottom: 108.2, x: 100.3, y: 50.2, toJSON() {} });
    boardScale(1);
    vi.advanceTimersByTime(SETTLE_MS + 100);
    expect(canvas!.style.width).toBe('58px');
    const moved = () => canvas!.style.translate.split(' ').map(parseFloat);
    expect(moved()[0]).toBeCloseTo(-0.3, 3);
    expect(moved()[1]).toBeCloseTo(-0.2, 3);
    // A pan to another fraction of a pixel: placed again, cut again not at all.
    const before = drawn(canvas!);
    box.getBoundingClientRect = () => ({ left: 220.6, top: 50, width: 58, height: 58, right: 278.6, bottom: 108, x: 220.6, y: 50, toJSON() {} });
    boardScale(1);
    vi.advanceTimersByTime(SETTLE_MS + 20);
    expect(moved()[0]).toBeCloseTo(0.4, 3);
    expect(moved()[1] ?? 0).toBeCloseTo(0, 3);
    expect(canvas!.width).toBe(58);
    expect(drawn(canvas!)).toBeLessThanOrEqual(before + 3);
  });
});

describe('the orchestrator\'s card', () => {
  it('carries the ringless globe, with its name and state where they were', () => {
    act(() => {
      root.render(createElement(OrchestratorCard, {
        ref: () => {}, cardId: 'pin', zoneName: 'Zone', registered: false, selected: false, hit: '', now: 0, onOpen: () => {},
      }));
    });
    const globe = host.querySelector('.orchestrator-globe canvas')!;
    expect(globe.getAttribute('data-globe')).toBe('board');
    expect(globe.hasAttribute('data-ring')).toBe(false);
    expect(globe.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('button.orchestrator-open')!.getAttribute('aria-label')).toBe('Project orchestrator in Zone');
    expect(host.textContent).toContain('Start conversation');
  });
});
