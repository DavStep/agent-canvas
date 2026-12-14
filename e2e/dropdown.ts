import { expect, type Locator } from '@playwright/test';

async function openList(trigger: Locator) {
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  const id = await trigger.getAttribute('aria-controls');
  const list = trigger.page().locator(`[id=${JSON.stringify(id)}]`);
  await expect(list).toBeVisible();
  return list;
}

export async function pickDropdown(trigger: Locator, choice: string | { label: string }) {
  const list = await openList(trigger);
  const value = typeof choice === 'string' ? choice : choice.label;
  const row = typeof choice === 'string' ? list.locator(`[role="option"][value=${JSON.stringify(value)}]`) : null;
  if (row && await row.count()) await row.click();
  else await list.locator(`[role="option"][data-search=${JSON.stringify(value)}]`).click();
}

async function dismissList(trigger: Locator, list: Locator) {
  await trigger.page().keyboard.press('Escape');
  // The popover can still be visible during exit but no longer accepts clicks.
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(list).toBeHidden();
}

export async function expectChoices(trigger: Locator, labels: (string | RegExp)[], firstOnly = false) {
  const list = await openList(trigger);
  const options = list.getByRole('option');
  if (firstOnly) await expect(options.first()).toHaveText(labels[0]!);
  else await expect(options).toHaveText(labels);
  await dismissList(trigger, list);
}

export async function expectAbsentChoices(trigger: Locator, labels: string[]) {
  const list = await openList(trigger);
  for (const label of labels) await expect(list.getByRole('option').filter({ hasText: label })).toHaveCount(0);
  await dismissList(trigger, list);
}
