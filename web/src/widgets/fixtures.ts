// Invented data for the widget kit's gallery and tests (docs/widget-kit.md, "Gallery and tests"):
// a small canvas, a week of usage, and one widget per block type and state. Nothing here is the
// owner's: the repository is public.
import type { Widget } from '../../../shared/widgets/schema.ts';
import type { Layout, SessionView, Snapshot } from '../../../shared/types.ts';
import type { UsagePeriod, UsageSummary } from '../../../shared/usage.ts';

export const FIXTURE_NOW = Date.UTC(2026, 11, 1, 12, 0);
const MIN = 60_000;

const session = (id: string, name: string, state: SessionView['state'], extra: Partial<SessionView> = {}): SessionView => ({
  id, provider: 'claude', hostId: null, name, cwd: '/work/shop', folder: '/work/shop', state, need: null, activity: null,
  recentSteps: [], rawStatus: state, stateSince: FIXTURE_NOW - 7 * MIN, startedAt: FIXTURE_NOW - 60 * MIN, branch: 'main',
  model: 'claude-opus-5-5', lastPrompt: null, lastAnswer: null, subagents: [], owner: 'here', ownerNote: null, host: null, ...extra,
} as SessionView);

export const FIXTURE_SESSIONS: SessionView[] = [
  session('s1', 'Checkout: fix the coupon total', 'needs_you', { need: 'permission', stateSince: FIXTURE_NOW - 2 * MIN }),
  session('s2', 'Login: rate-limit retries', 'working', {
    activity: 'Running the tests', lastPrompt: 'Add exponential backoff to login retries and cover it with tests', branch: 'fix/login-backoff',
    recentSteps: [{ label: 'Edited server/auth/retry.ts', status: 'done' }, { label: 'npm test -- auth', status: 'running' }] as SessionView['recentSteps'],
  }),
  session('s3', 'Search: index product tags', 'working', { activity: 'Reading the indexer', stateSince: FIXTURE_NOW - 12 * MIN }),
  session('s4', 'Docs: release notes', 'idle', { completedAt: FIXTURE_NOW - 3 * MIN }),
  session('s5', 'Payments: webhook retries', 'needs_you', { need: 'interrupted', interruption: { kind: 'limit', reason: 'limit', at: FIXTURE_NOW - 20 * MIN } as never, stateSince: FIXTURE_NOW - 20 * MIN }),
];

export const FIXTURE_LAYOUT: Layout = {
  version: 1,
  zones: [
    { id: 'z-shop', name: 'Shop', kind: 'folder', folder: '/work/shop', x: 0, y: 0, hueIndex: 0 },
    { id: 'z-docs', name: 'Docs', kind: 'folder', folder: '/work/docs', x: 0, y: 0, hueIndex: 1 },
  ],
  assignments: { s1: 'z-shop', s2: 'z-shop', s3: 'z-shop', s4: 'z-docs', s5: 'z-shop' },
  items: [1, 2, 3].map((i) => ({ id: `img-${i}`, kind: 'image', caption: `Screenshot ${i}` })) as Layout['items'],
};

export const FIXTURE_SNAPSHOT = {
  sessions: FIXTURE_SESSIONS,
  openThreads: [
    { id: 't1', title: 'Coupon rounding', question: 'Should totals round per line or on the order total?' },
    { id: 't2', title: 'Retry ceiling', question: 'Is 5 retries over 30 s the right ceiling for login?' },
  ],
  activityLog: [],
} as unknown as Snapshot;

const DAYS = ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01'];
const WORK = [1.2e6, 2.1e6, 1.6e6, 3.4e6, 2.8e6, 0.9e6, 2.2e6];
export function fixtureUsage(period: UsagePeriod): UsageSummary {
  return {
    period, from: FIXTURE_NOW - 7 * 86_400_000, to: FIXTURE_NOW, share: 0.18, dayUnit: 'day', top: [], pricesChecked: '2026-11-01', since: 0, backfilling: false,
    overhead: { turns: 40, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 9.1, unpriced: 0 },
    work: { turns: 210, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 41.2, unpriced: 0 },
    rows: [{ group: 'work', cost: 41.2 }, { group: 'overhead', cost: 9.1 }] as UsageSummary['rows'],
    days: DAYS.map((day, i) => ({ day, work: WORK[i]!, overhead: WORK[i]! * 0.2 })),
  };
}

const diff = `--- a/server/cart/total.ts
+++ b/server/cart/total.ts
@@ -12,7 +12,8 @@ export function total(cart: Cart): number {
   const sub = cart.lines.reduce((n, l) => n + l.price * l.qty, 0);
-  return sub - discount(cart);
+  const off = Math.min(discount(cart), sub);
+  return Math.round((sub - off) * 100) / 100;
 }`;

const w = (id: string, title: string | undefined, blocks: Widget['blocks']): Widget => ({ id: `w-${id}`, ...(title ? { title } : {}), blocks, at: FIXTURE_NOW });

/** One widget per block type and state; `key` names it in the gallery and tests. */
export const FIXTURE_WIDGETS: { key: string; label: string; widget: Widget }[] = [
  { key: 'status', label: 'Status: bound to the canvas, and literal rows', widget: w('status', 'Needs you', [
    { type: 'status', sessions: { state: 'needs_you' } },
    { type: 'status', title: 'Checks', items: [{ label: 'Staging deploy', detail: 'Healthy', tone: 'ok' }, { label: 'Nightly e2e', detail: '2 failed', tone: 'error' }, { label: 'Lint', detail: 'Running', tone: 'busy' }] },
  ]) },
  { key: 'status-empty', label: 'Status: nothing matches', widget: w('status-empty', 'Cut off', [{ type: 'status', sessions: { state: 'interrupted', zone: 'z-docs' } }]) },
  { key: 'stats', label: 'Stats', widget: w('stats', 'The canvas now', [{ type: 'stats', items: [
    { label: 'Sessions', value: '11' }, { label: 'Need you', value: '2', tone: 'warn' }, { label: 'Working', value: '4', tone: 'busy' }, { label: 'Cut off', value: '1', tone: 'error', detail: 'usage limit' },
  ] }]) },
  { key: 'table', label: 'Table', widget: w('table', 'Slowest endpoints', [{ type: 'table', columns: ['Endpoint', 'p95 ms', 'Calls'], rows: [['/cart/total', 412, 18230], ['/login', 230, 9120], ['/search', 188, 40211], ['/orders', 120, 3002]] }]) },
  { key: 'table-long', label: 'Table: 50 rows, long cells', widget: w('table-long', 'Every route', [{ type: 'table', columns: ['Route', 'Owner', 'p95 ms'],
    rows: Array.from({ length: 50 }, (_, i) => [`/api/v2/resources/${i}/with/a/rather/long/path/segment`, i % 2 ? 'Payments team' : 'Storefront', 100 + i * 7]) }]) },
  { key: 'chart-line', label: 'Chart: line, two series', widget: w('chart-line', 'Test time', [{ type: 'chart', kind: 'line', unit: 's', categories: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    series: [{ label: 'unit', values: [41, 44, 39, 52, 48, 46, 43] }, { label: 'e2e', values: [80, 92, 88, 101, 97, 95, 90] }] }]) },
  { key: 'chart-line-long', label: 'Chart: line, 24 points', widget: w('chart-line-long', 'Tool calls per hour', [{ type: 'chart', kind: 'line',
    categories: Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00`), series: [{ label: 'calls', values: Array.from({ length: 24 }, (_, i) => Math.round(40 + 30 * Math.sin(i / 3) + i)) }] }]) },
  { key: 'chart-column', label: 'Chart: column, bound to usage', widget: w('chart-column', 'Tokens this week', [{ type: 'chart', kind: 'column', usage: '7d', unit: 'tokens' }]) },
  { key: 'chart-column-series', label: 'Chart: column, two series', widget: w('chart-column-series', 'Turns by day', [{ type: 'chart', kind: 'column', categories: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    series: [{ label: 'Work', values: [32, 41, 28, 50, 44] }, { label: 'Agents', values: [8, 6, 9, 12, 7] }] }]) },
  { key: 'chart-bar', label: 'Chart: bar', widget: w('chart-bar', 'Cost by project', [{ type: 'chart', kind: 'bar', items: [{ label: 'Shop', value: 24.1, display: '$24.10' }, { label: 'Docs', value: 9.4, display: '$9.40' }, { label: 'Infra', value: 6.2, display: '$6.20' }] }]) },
  { key: 'chart-donut', label: 'Chart: donut', widget: w('chart-donut', 'Sessions by state', [{ type: 'chart', kind: 'donut', unit: 'sessions', items: [{ label: 'Working', value: 4, tone: 'ok' }, { label: 'Needs you', value: 2, tone: 'warn' }, { label: 'Idle', value: 5, tone: 'idle' }] }]) },
  { key: 'chart-empty', label: 'Chart: no data', widget: w('chart-empty', 'Errors this week', [{ type: 'chart', kind: 'line', categories: [], series: [{ label: 'errors', values: [] }] }]) },
  { key: 'files', label: 'Files with a diff', widget: w('files', 'What changed', [{ type: 'files', files: [{ path: 'server/cart/total.ts', added: 2, removed: 1, status: 'modified' }, { path: 'server/cart/total.test.ts', added: 18, removed: 0, status: 'added' }, { path: 'web/src/checkout/a/very/deep/folder/structure/CouponSummary.tsx', added: 4, removed: 9, status: 'modified' }], diff }]) },
  { key: 'gallery', label: 'Gallery', widget: w('gallery', 'Screenshots', [{ type: 'gallery', images: [{ item: 'img-1', caption: 'Cart' }, { item: 'img-2', caption: 'Checkout' }, { item: 'img-3', caption: 'Receipt' }] }]) },
  { key: 'timeline', label: 'Timeline: steps and progress', widget: w('timeline', 'Release 0.0.4', [{ type: 'timeline', progress: { done: 3, total: 5 }, steps: [
    { label: 'Tests', status: 'done' }, { label: 'Typecheck', status: 'done' }, { label: 'Package', status: 'active', detail: 'electron-builder' }, { label: 'Install', status: 'pending' }, { label: 'Smoke test', status: 'pending' },
  ] }]) },
  { key: 'timeline-live', label: 'Timeline: bound to a session', widget: w('timeline-live', 'Login: rate-limit retries', [{ type: 'timeline', session: 's2' }]) },
  { key: 'carousel', label: 'Swipe carousel', widget: w('carousel', 'Memory capabilities', [{ type: 'carousel', items: [
    { type: 'text', markdown: '### Shared memory\nLessons can carry between projects.' },
    { type: 'text', markdown: '### Project memory\nA project remembers its own decisions.' },
    { type: 'text', markdown: '### Handoffs\nA coordinator gives the next worker the result.' },
  ] }]) },
  { key: 'actions', label: 'Actions', widget: w('actions', 'Next steps', [{ type: 'actions', items: [
    { label: 'Open checkout', action: { kind: 'open_session', id: 's1' } }, { label: 'Show the zone', action: { kind: 'navigate_board', target: 'zone', id: 'z-shop' } },
    { label: 'Ask for a summary', action: { kind: 'ask', text: 'Summarise what changed today' } }, { label: 'Stop payments', tone: 'danger', action: { kind: 'tool', name: 'stop_session', args: { id: 's5' } } },
  ] }]) },
  { key: 'text', label: 'Text', widget: w('text', undefined, [{ type: 'text', markdown: '**Two sessions need you.** The coupon fix wants permission to run `npm test`, and payments was cut off by a limit.\n\n- Approve the test run\n- Resume payments after the reset' }]) },
  { key: 'card-session', label: 'Card: session', widget: w('card-session', undefined, [{ type: 'session', id: 's2' }]) },
  { key: 'card-zone', label: 'Card: zone', widget: w('card-zone', undefined, [{ type: 'zone', id: 'z-shop' }]) },
  { key: 'card-usage', label: 'Card: usage', widget: w('card-usage', undefined, [{ type: 'usage', period: '7d' }]) },
  { key: 'card-threads', label: 'Card: threads', widget: w('card-threads', undefined, [{ type: 'threads' }]) },
  { key: 'overview', label: 'A widget of several blocks', widget: w('overview', 'The canvas now', [
    { type: 'stats', items: [{ label: 'Sessions', value: '11' }, { label: 'Need you', value: '2', tone: 'warn' }, { label: 'Working', value: '4', tone: 'busy' }] },
    { type: 'status', title: 'Needs you', sessions: { state: 'needs_you' } },
    { type: 'chart', kind: 'donut', title: 'By state', items: [{ label: 'Working', value: 4, tone: 'ok' }, { label: 'Needs you', value: 2, tone: 'warn' }, { label: 'Idle', value: 5, tone: 'idle' }] },
    { type: 'actions', items: [{ label: 'Fit the board', action: { kind: 'navigate_board', target: 'fit' } }, { label: 'What changed today?', action: { kind: 'ask', text: 'What changed today?' } }] },
  ]) },
  { key: 'long-text', label: 'Long words everywhere (the schema\'s longest)', widget: w('long-text', 'Release checklist for the payments service and its webhooks', [
    { type: 'stats', items: [{ label: 'Status of the release candidate', value: 'Waiting on review from two owners' }, { label: 'Open', value: '12' }, { label: 'Blocked by the payments team', value: '3', tone: 'warn' }] },
    { type: 'table', columns: ['The endpoint that was called by the webhook worker overnight', 'Median latency in milliseconds over the last day', 'Calls'], rows: [['/payments/webhooks/deliveries/retry-failed-deliveries', 412, 18230], ['/login', 230, 9120]] },
    { type: 'chart', kind: 'column', categories: ['Monday the first of December', 'Tuesday the second of Decem', 'Wednesday the third', 'Thursday', 'Friday the fifth'], series: [{ label: 'Calls', values: [12, 30, 18, 25, 9] }] },
    { type: 'status', items: [{ label: 'Payments: retry the webhook deliveries that failed overnight', detail: 'Failed because the signing secret rotated', tone: 'error' }] },
    { type: 'chart', kind: 'bar', items: [{ label: 'Payments: retry the webhook deliveries t', value: 40 }, { label: 'Other', value: 12 }] },
  ]) },
  { key: 'unknown', label: 'A block this version does not know', widget: { id: 'w-unknown', title: 'From a newer app', at: FIXTURE_NOW, blocks: [{ type: 'map', title: 'A map block this version does not know' } as never] } },
];
