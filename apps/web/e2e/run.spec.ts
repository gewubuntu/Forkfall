import { applyAction, card, createDuel, legalActions, startRun, type Action, type BoonId, type RunState, type Seat } from '@forkfall/engine';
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

/** A saved duel as full as the board gets: both sides play units and never attack, until five a side and ten in hand. */
function crowdedRun() {
  const boons: BoonId[] = ['swarm', 'bodyguard', 'insider', 'insider'];
  const run: RunState = { ...startRun('0x' + 'ab'.repeat(32), 'agents'), boons, path: [0, 0, 0, 0, 0, 0], wins: 6 };
  let g = createDuel(run).state;
  const moves: { seat: Seat; action: Action }[] = [];
  for (let i = 0; i < 80 && !(g.active === 0 && g.players[0].hand.length === 10 && g.players.every((p) => p.board.length === 5)); i++) {
    const p = g.players[g.active];
    const unit = legalActions(g, g.active).find((a) => a.type === 'play' && !a.ape && card(p.hand.find((h) => h.uid === a.uid)!.cardId).type === 'unit');
    const move = { seat: g.active, action: p.board.length < 5 && unit ? unit : { type: 'endTurn' } as Action };
    moves.push(move);
    g = applyAction(g, move.seat, move.action).state;
  }
  return { day: null, run, moves };
}

// The hand used to start below the fold on laptops, and the first cards of a big hand couldn't be reached.
for (const [w, h] of [[1280, 800], [1366, 650], [1280, 650], [1440, 900]] as const) {
  test(`a full board and a ten-card hand fit a ${w}×${h} window`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/run');
    await page.evaluate((s) => localStorage.setItem('ff.run.v1', JSON.stringify(s)), crowdedRun());
    await page.reload();
    await page.getByRole('button', { name: 'Continue run' }).click();
    await expect(page.locator('.hand .gcard')).toHaveCount(10);
    await expect(page.locator('.lane .gcard')).toHaveCount(10);
    // The cards first slide in from the right.
    await page.locator('.hand').evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).filter((a) => a.effect?.getTiming().iterations === 1).map((a) => a.finished)));
    const box = (await page.locator('.hand').boundingBox())!;
    for (const c of await page.locator('.hand .gcard').all()) {
      const b = (await c.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(box.x);
      expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width);
      expect(b.y + b.height).toBeLessThanOrEqual(h);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(w);
  });
}

test('a damaged save opens the lobby, not a blank page', async ({ page }) => {
  await page.goto('/run');
  await page.evaluate(() => {
    localStorage.setItem('ff.run.v1', '{"day":null,"moves":[],"run":{"seed":"0x1","race":"elves","boons":[],"wins":1,"phase":"fork"}}');
    localStorage.setItem('ff.run.stats.v1', '{"daily":null}');
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play today’s run' })).toBeVisible();
});

test('a lobby left open past midnight UTC starts the new day’s run', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-28T23:59:00Z') });
  await page.goto('/run');
  await expect(page.getByRole('button', { name: 'Play today’s run' })).toBeVisible();
  await page.clock.fastForward('06:00');
  await page.getByRole('button', { name: 'Play today’s run' }).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ff.run.v1')!).day)).toBe('2026-12-29');
});

test('the fork names the Treasury the next duel really starts with', async ({ page }) => {
  await page.goto('/run');
  await page.evaluate(() => localStorage.setItem('ff.run.v1', JSON.stringify({
    day: null, moves: [], run: { seed: '0x' + 'ab'.repeat(32), race: 'agents', boons: ['short'], path: [0], wins: 2, phase: 'fork' },
  })));
  await page.reload();
  await page.getByRole('button', { name: 'Continue run' }).click();
  await expect(page.locator('.fork-next')).toContainText('16 Treasury'); // 20, less 4 for Short Seller
});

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

test.describe('buttons that must not look like the others', () => {
  const { defaultBrowserType: _, ...pixel } = devices['Pixel 7'];
  test.use(pixel);
  test('"Tap again to end" is orange, and ending a run for good is red', async ({ page }) => {
    // Block buttons are painted by their pseudo-elements, so a plain background on a variant would be hidden behind them.
    const face = (name: RegExp, part: '::before' | '::after') => page.getByRole('button', { name }).evaluate((e, p) => { const s = getComputedStyle(e, p); return `${s.backgroundImage} ${s.backgroundColor}`; }, part);
    await page.goto('/run');
    await page.evaluate((s) => localStorage.setItem('ff.run.v1', JSON.stringify(s)), crowdedRun());
    await page.reload();
    await page.getByRole('button', { name: 'Give up' }).tap();
    expect(await face(/^End it at/, '::after')).toContain('rgb(74, 20, 32)');
    await page.getByRole('button', { name: 'Continue run' }).tap();
    await page.getByRole('button', { name: 'End turn' }).tap();
    expect(await face(/^Tap again to end/, '::before')).toContain('rgb(245, 184, 74)');
  });
});
