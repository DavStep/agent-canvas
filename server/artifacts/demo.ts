// The demo's artifacts: stand-ins written into its throwaway profile as a session would leave
// them, so the store reads them the ordinary way. One finished session with a plan, its to-dos,
// a diff and a walkthrough.json with two screenshots; one working session part-way through; and
// one that another app is running (a comment on it can only be queued), with a plan and to-dos.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { CapturedEdit } from './capture.ts';
import { APP_DIR, sessionKey } from './store.ts';
import { MANIFEST_NAME } from './manifest.ts';

const HOME = '/Users/demo/Documents';
const MIN = 60_000;

const PRODUCTS_DIFF = [
  '@@ -1,6 +1,8 @@',
  " import { isProduction } from '../env';",
  ' ',
  ' export const PRODUCT_IDS = {',
  "-  gems: 'gems_100_sandbox',",
  "+  gems: isProduction ? 'gems_100' : 'gems_100_sandbox',",
  "+  coins: isProduction ? 'coins_500' : 'coins_500_sandbox',",
  ' };',
  ' ',
  '+export const productId = (key: keyof typeof PRODUCT_IDS): string => PRODUCT_IDS[key];',
  '',
].join('\n');

const STORE_DIFF = [
  '@@ -12,7 +12,7 @@',
  ' export async function loadOffers(): Promise<Offer[]> {',
  '   const ids = Object.values(PRODUCT_IDS);',
  '-  const products = await store.fetch(ids, { sandbox: true });',
  '+  const products = await store.fetch(ids, { sandbox: !isProduction });',
  '   return products.map(toOffer);',
  ' }',
  '',
].join('\n');

const TEST_DIFF = [
  '@@ -0,0 +1,9 @@',
  "+import { expect, test } from 'vitest';",
  "+import { productId } from './products';",
  '+',
  "+test('production uses the live product ids', () => {",
  "+  expect(productId('gems')).toBe('gems_100');",
  '+});',
  '',
].join('\n');

const PLAN = [
  '# Fix purchases in production',
  '',
  'Purchases fail outside the sandbox because the product ids are the sandbox ones everywhere.',
  '',
  '1. Read `products.ts` and the store client to see where the ids are chosen.',
  '2. Choose the id by environment in `products.ts`, keeping the sandbox ids for development.',
  '3. Stop forcing `sandbox: true` in `loadOffers`.',
  '4. Add a test that production resolves the live ids.',
  '5. Run the tests and check the purchase sheet on a production build.',
].join('\n');

const RECONNECT_DIFF = [
  '@@ -18,6 +18,9 @@',
  ' export function ReconnectDialog({ attempt, onRetry }: Props) {',
  '   const [open, setOpen] = useState(true);',
  '+  // Keep the dialog mounted through its exit, so the fade can finish.',
  '+  const closing = useClosing(open, 180);',
  '+',
  '   return (',
  '     <Dialog open={open} onClose={() => setOpen(false)}>',
  '',
].join('\n');

const edit = (id: string, at: number, file: string, unified: string): CapturedEdit => {
  const lines = unified.split('\n');
  return { id, at, path: file, unified, added: lines.filter((l) => l.startsWith('+')).length, removed: lines.filter((l) => l.startsWith('-')).length };
};

/** Writes the demo's artifacts under `root`; `shots` are the screenshots' bytes by file name. */
export async function writeDemoArtifacts(root: string, shots: Record<string, Buffer>, now = Date.now()): Promise<void> {
  const done = path.join(root, sessionKey('demo-purchases'));
  const working = path.join(root, sessionKey('demo-reconnect'));
  await fs.mkdir(path.join(done, APP_DIR), { recursive: true });
  await fs.mkdir(path.join(working, APP_DIR), { recursive: true });
  const elsewhere = path.join(root, sessionKey('demo-dbviz'));
  await fs.mkdir(path.join(elsewhere, APP_DIR), { recursive: true });
  await fs.writeFile(path.join(elsewhere, APP_DIR, 'index.json'), JSON.stringify({
    v: 1, sessionId: 'demo-dbviz', name: 'Database visualization dashboard', cwd: `${HOME}/garden-dashboard`,
    plan: {
      title: 'Plan', at: now - 20 * MIN, source: 'message',
      markdown: 'Plan for the dashboard:\n\n1. Map the schema and the size of each table.\n2. Draw the table sizes as a bar chart, largest first.\n3. Add a filter by schema.',
    },
    tasks: {
      at: now - 11 * MIN,
      items: [
        { label: 'Map the database schema', status: 'active' },
        { label: 'Build the table size chart', status: 'done' },
        { label: 'Filter by schema', status: 'pending' },
      ],
    },
    edits: [], media: [], checks: [], version: null, answer: null, manifestFrom: null, updatedAt: now - 11 * MIN,
  }));
  const cwd = `${HOME}/garden-sim`;
  const names = Object.keys(shots);
  for (const [name, bytes] of Object.entries(shots)) await fs.writeFile(path.join(done, name), bytes);

  await fs.writeFile(path.join(done, MANIFEST_NAME), JSON.stringify({
    v: 1,
    title: 'Purchases work in production',
    summary: 'Product ids are now chosen by environment, and the store is no longer asked for sandbox products in production. Checked on a production build: the purchase sheet lists both products with live prices.',
    version: '1.8.2',
    checks: [
      { label: 'npm test', status: 'pass', detail: '43 passed' },
      { label: 'npm run typecheck', status: 'pass' },
      { label: 'Purchase sheet on a production build', status: 'pass', detail: 'Both products listed' },
      { label: 'Restore purchases', status: 'skip', detail: 'Needs a sandbox account' },
    ],
    media: [
      { file: names[0], caption: 'The shop after the fix' },
      { file: names[1], caption: 'The purchase sheet with live prices', check: 'Purchase sheet on a production build' },
      ...(shots['playback.webm'] ? [{ file: 'playback.webm', caption: 'Recording playback sample' }] : []),
    ].filter((m) => m.file !== undefined),
  }, null, 2));

  await fs.writeFile(path.join(done, APP_DIR, 'index.json'), JSON.stringify({
    v: 1, sessionId: 'demo-purchases', name: 'Purchases unavailable in production', cwd,
    plan: { title: 'Fix purchases in production', markdown: PLAN, at: now - 40 * MIN, source: 'plan-mode' },
    tasks: {
      at: now - 15 * MIN,
      items: [
        { label: 'Find where the product ids are chosen', status: 'done' },
        { label: 'Choose ids by environment', status: 'done' },
        { label: 'Stop forcing the sandbox in loadOffers', status: 'done' },
        { label: 'Add a test for the production ids', status: 'done' },
        { label: 'Check the purchase sheet on a production build', status: 'done' },
      ],
    },
    edits: [
      edit('demo-e1', now - 30 * MIN, `${cwd}/src/purchases/products.ts`, PRODUCTS_DIFF),
      edit('demo-e2', now - 28 * MIN, `${cwd}/src/purchases/store.ts`, STORE_DIFF),
      edit('demo-e3', now - 25 * MIN, `${cwd}/src/purchases/products.test.ts`, TEST_DIFF),
    ],
    media: [], checks: [], version: null, answer: null, manifestFrom: null, updatedAt: now - 14 * MIN,
  }));

  await fs.writeFile(path.join(working, APP_DIR, 'index.json'), JSON.stringify({
    v: 1, sessionId: 'demo-reconnect', name: 'Reconnection dialog and animation issues', cwd,
    plan: {
      title: 'Plan', at: now - 9 * MIN, source: 'message',
      markdown: 'Plan for the reconnection dialog:\n\n1. Keep the dialog mounted through its exit so the fade can finish.\n2. Replace the spinner jump with one easing for both directions.\n3. Check it with Reduce Motion on.',
    },
    tasks: {
      at: now - 2 * MIN,
      items: [
        { label: 'Keep the dialog mounted through its exit', status: 'done' },
        { label: 'One easing for the spinner, both ways', status: 'active' },
        { label: 'Check with Reduce Motion on', status: 'pending' },
      ],
    },
    edits: [edit('demo-r1', now - 4 * MIN, `${cwd}/web/src/ReconnectDialog.tsx`, RECONNECT_DIFF)],
    media: [], checks: [], version: null, answer: null, manifestFrom: null, updatedAt: now - 2 * MIN,
  }));
}

/** Test-only (AGENT_CANVAS_DEMO_ARTIFACTS=all): a plan, a task list and a changed file for every
    session named that has nothing yet, so the board can be measured with a strip on each card. */
export async function writeDemoStrips(root: string, ids: readonly string[], now = Date.now()): Promise<void> {
  for (const [n, id] of ids.entries()) {
    const dir = path.join(root, sessionKey(id), APP_DIR);
    if (await fs.stat(path.join(dir, 'index.json')).then(() => true, () => false)) continue;
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({
      v: 1, sessionId: id, name: id, cwd: HOME,
      plan: { title: 'Plan', markdown: 'Plan:\n\n1. Read it\n2. Change it\n3. Check it', at: now, source: 'message' },
      tasks: { at: now, items: [{ label: 'Read it', status: 'done' }, { label: 'Change it', status: n % 2 ? 'done' : 'active' }, { label: 'Check it', status: 'pending' }] },
      edits: [edit(`strip-${n}`, now, `${HOME}/src/file-${n}.ts`, RECONNECT_DIFF)],
      media: [], checks: [], version: null, answer: null, manifestFrom: null, updatedAt: now,
    }));
  }
}

