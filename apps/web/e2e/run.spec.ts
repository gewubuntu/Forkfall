import { devices, expect, test, type Page } from '@playwright/test';

/** Play the open duel by ending every turn: the bot wins it, or the test gives up. */
async function passUntilOver(page: Page) {
  await expect(async () => {
    if (await page.locator('.run-over').isVisible()) return;
    const end = page.getByRole('button', { name: /^(End turn|Tap again to end)$/ });
    if (await end.isVisible()) await end.click({ timeout: 1000 });
    expect(await page.locator('.run-over').isVisible()).toBe(true);
  }).toPass({ timeout: 80_000, intervals: [250] });
}

test('Play now starts a run with no wallet; it survives a reload, and one loss ends it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.getByRole('link', { name: 'Play now' }).click();
  await expect(page).toHaveURL(/\/run$/);
  await page.getByRole('radio', { name: /^Brokers/ }).click();
  await page.getByRole('button', { name: 'Play today’s run' }).click();
  await expect(page.getByText('Duel 1 of 7')).toBeVisible();

  // A move, then a reload: the lobby offers the same run, and the duel is where it was left.
  await page.getByRole('button', { name: 'End turn' }).click();
  await expect(page.getByRole('button', { name: 'End turn' })).toBeVisible({ timeout: 20_000 });
  const board = () => page.locator('.arena').evaluate((e) => [...e.querySelectorAll('.t-val, .side-stats, .hand .gc-name, .lane .gc-name')].map((x) => x.textContent));
  const before = await board();
  await page.reload();
  await page.getByRole('button', { name: 'Continue run' }).click();
  await expect.poll(board).toEqual(before);

  await passUntilOver(page);
  await expect(page.getByRole('heading', { name: '0 of 7 won' })).toBeVisible();
  // The day's one try is spent; free runs stay open.
  await page.getByRole('button', { name: 'Change race' }).click();
  await expect(page.getByText('Today’s Daily Run: 0 of 7')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play today’s run' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Free run' }).click();
  await expect(page.getByText('Duel 1 of 7')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a won duel leads to a fork, and the boon taken is in the next duel', async ({ page }) => {
  await page.goto('/run');
  await page.evaluate(() => localStorage.setItem('ff.run.v1', JSON.stringify({
    day: null, moves: [], run: { seed: '0x' + 'ab'.repeat(32), race: 'agents', boons: [], path: [], wins: 1, phase: 'fork' },
  })));
  await page.reload();
  await page.getByRole('button', { name: 'Continue run' }).click();
  await expect(page.locator('.fork-option')).toHaveCount(2);
  await page.locator('.fork-option').first().click();
  await expect(page.getByText('Duel 2 of 7')).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ff.run.v1')!).run);
  expect(saved).toMatchObject({ phase: 'duel', path: [0] });
  expect(saved.boons).toHaveLength(1);
});

// The hand used to start below the fold on laptops.
for (const [w, h] of [[1280, 800], [1366, 650], [1440, 900]] as const) {
  test(`the whole board and hand fit a ${w}×${h} window`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/run');
    await page.getByRole('button', { name: 'Free run' }).click();
    await page.locator('.hand .gcard').first().waitFor();
    // Units on both sides make the lanes as tall as they get.
    await expect.poll(() => page.locator('.hand').evaluate((e) => e.getBoundingClientRect().bottom)).toBeLessThanOrEqual(h);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(w);
  });
}

test.describe('phone', () => {
  const { viewport, userAgent, deviceScaleFactor } = devices['Pixel 7'];
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile: true, hasTouch: true });
  test('the landing page and a run fit the screen; a tap shows what an attack would do', async ({ page }) => {
    await page.goto('/');
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(await wide()).toBe(0);
    const cta = (await page.getByRole('link', { name: 'Learn in 3 minutes' }).boundingBox())!;
    expect(cta.x + cta.width).toBeLessThanOrEqual(viewport.width);

    await page.goto('/run');
    await page.evaluate(() => localStorage.setItem('ff.run.v1', JSON.stringify({
      day: null, moves: [], run: { seed: '0x' + 'cd'.repeat(32), race: 'agents', boons: ['swarm'], path: [0, 0, 0], wins: 3, phase: 'duel' },
    })));
    await page.reload();
    await page.getByRole('button', { name: 'Continue run' }).tap();
    await expect(page.locator('header.header')).toBeHidden();
    expect(await wide()).toBe(0);
    // Both sides start with Drones that can attack at once: 1/1 into 1/1 is a trade.
    await page.locator('.side.me .gcard.is-ready').first().tap();
    const target = page.locator('.side.opp .gcard.is-target').first();
    await expect(target.locator('.gc-forecast')).toContainText('DESTROYS');
    await expect(target.locator('.gc-forecast')).toContainText('you lose it');
  });
});
