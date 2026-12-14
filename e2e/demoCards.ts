import { expect, type Page } from '@playwright/test';

// The default demo folds two idle sessions after eight hours. Tests that exercise all
// eleven cards need the same board with the Settings preference set to Never.
export async function showAllDemoCards(page: Page) {
  await expect(page.locator('article.card').first()).toBeAttached();
  const changed = await page.evaluate(() => {
    const key = 'agent-canvas.card-slots';
    const settings = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (settings.foldAfterHours === null) return false;
    localStorage.setItem(key, JSON.stringify({ ...settings, foldAfterHours: null }));
    return true;
  });
  if (changed) await page.reload();
  await expect(page.locator('article.card')).toHaveCount(11);
}
