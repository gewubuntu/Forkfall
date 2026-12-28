import { dailyPuzzle, FIRST_PUZZLE, puzzleState, solve, type Puzzle } from '@forkfall/engine';
import { devices, expect, test, type Page } from '@playwright/test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { installTestWallet } from './wallet.ts';

/** The page's own day: a test that runs over midnight UTC still agrees with it. */
const today = (page: Page) => page.evaluate(() => new Date().toISOString().slice(0, 10));

/** Win the puzzle on the page with the solver's line, one click at a time, as a player does. */
async function win(page: Page, puzzle: Puzzle) {
  const unit = (uid: number) => page.locator(`.pz-board [data-uid="${uid}"]`);
  for (const a of solve(puzzleState(puzzle))!) {
    if (a.type === 'attack') {
      await unit(a.attacker).click();
      await (a.target === 'treasury' ? page.locator('.pz-treasury') : unit(a.target)).click();
    } else if (a.type === 'play') {
      await page.locator(`.pz-board [data-hand="${a.uid}"]`).click();
      if (typeof a.target === 'number') await unit(a.target).click();
      else if (a.target === 'enemyTreasury') await page.locator('.pz-treasury').click();
    }
  }
}

function watch(page: Page) {
  const seen = { errors: [] as string[], scripts: [] as string[], api: [] as string[] };
  page.on('pageerror', (e) => seen.errors.push(e.message));
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (r.resourceType() === 'script') seen.scripts.push(path);
    if (path.startsWith('/v1/')) seen.api.push(path);
  });
  return seen;
}

test('the landing page needs no wallet code and no server, and starts nothing beyond what it declares', async ({ page }) => {
  const seen = watch(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Forkfall' })).toBeVisible();
  await page.locator('.l-footer').scrollIntoViewIfNeeded();
  await expect(page.getByRole('heading', { name: 'Win this turn' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(seen.scripts.filter((u) => /\/assets\/(main|AuthProvider|public|secp256k1|createTransport)-/.test(u))).toEqual([]);
  expect(seen.api).toEqual([]);
  expect(seen.errors).toEqual([]);
});

test('a newcomer wins the first puzzle on the landing page, then gets the day’s', async ({ page }) => {
  const seen = watch(page);
  await page.goto('/');
  await win(page, FIRST_PUZZLE);
  await expect(page.getByText('That’s a win.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Play a full duel' })).toHaveAttribute('href', '/run');
  await page.getByRole('button', { name: 'Today’s puzzle' }).click();
  await expect(page.getByRole('heading', { name: 'Today’s puzzle' })).toBeVisible();
  // The first puzzle is behind them for good.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Today’s puzzle' })).toBeVisible();
  await win(page, dailyPuzzle(await today(page)));
  await expect(page.getByText('Solved on your first try.')).toBeVisible();
  expect(seen.errors).toEqual([]);
});

test('a wrong move can be taken back by starting over, and the hint knows when a turn is lost', async ({ page }) => {
  await page.goto('/');
  // Rug Pull on the small unit deals 4 of the 6, and nothing is left to go around the Guard.
  const hint = page.getByRole('button', { name: 'Hint' });
  await page.locator('.pz-cards .gcard').click();
  await page.locator('.pz-row.mine .gcard').nth(1).click();
  await expect(page.locator('.pz-treasury .t-val')).toHaveText('2');
  await hint.click();
  await expect(page.locator('.pz-tip')).toHaveText(/can’t win any more/);
  await page.getByRole('button', { name: 'Start over' }).click();
  await hint.click();
  await expect(page.locator('.pz-tip')).toHaveText(/^(Attack|Play) /);
  await win(page, FIRST_PUZZLE);
  await expect(page.getByText('That’s a win.')).toBeVisible();
});

test('/puzzle keeps the week: earlier days stay open, later ones are closed, and a solve is remembered', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.clock.setFixedTime(new Date('2026-12-30T10:00:00Z')); // a Wednesday
  await page.goto('/puzzle');
  const week = page.getByRole('group', { name: 'This week’s puzzles' });
  await expect(week.getByRole('button')).toHaveCount(7);
  await expect(week.getByRole('button', { name: /Thursday.*not open yet/ })).toBeDisabled();
  await week.getByRole('button', { name: /^Monday, difficulty 1 of 7/ }).click();
  await expect(page.getByRole('heading', { name: 'Monday’s puzzle' })).toBeVisible();
  await win(page, dailyPuzzle('2026-12-28'));
  await expect(page.getByText('That’s your first daily puzzle.')).toBeVisible();
  await page.reload();
  await expect(week.getByRole('button', { name: 'Monday, difficulty 1 of 7, solved' })).toBeEnabled();
  await expect(page.getByRole('heading', { name: 'Today’s puzzle' })).toBeVisible();
});

test('the hero that comes with the page stays on screen until its code takes over: no spinner in between', async ({ page }) => {
  await page.route(/\/assets\/Landing-.*\.js/, async (r) => { await new Promise((ok) => setTimeout(ok, 1000)); await r.continue(); });
  // Every frame once the HTML is all there (on a busy machine a frame can fall between its header and its hero): is
  // "Play now" there, and is anything loading on top?
  await page.addInitScript(() => {
    const seen = ((window as unknown as { seen: string[] }).seen = []) as string[];
    const look = () => {
      if (document.readyState !== 'loading') seen.push(`${document.querySelector('.hero a[href="/run"]') ? 'hero' : 'no hero'}${document.querySelector('.gate .spinner') ? ' spinner' : ''}`);
      requestAnimationFrame(look);
    };
    look();
  });
  await page.goto('/');
  await expect(page.locator('.l-footer')).toBeAttached();
  expect(await page.evaluate(() => [...new Set((window as unknown as { seen: string[] }).seen)])).toEqual(['hero']);
});

test('an invite is kept when the visitor clicks before the page’s code is there', async ({ page }) => {
  const inviter = '0x00000000000000000000000000000000000000aa';
  await page.route(/\/assets\/Landing-.*\.js/, async (r) => { await new Promise((ok) => setTimeout(ok, 3000)); await r.continue().catch(() => {}); });
  await page.goto(`/?ref=${inviter}`, { waitUntil: 'commit' });
  await expect.poll(() => page.evaluate(() => localStorage.getItem('ff.ref')), { timeout: 2500 }).toContain(inviter);
});

test('each race band starts a run with that race picked', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('region', { name: 'The four races' }).getByRole('link', { name: /^Prophets/ }).click();
  await expect(page.getByRole('radio', { name: /^Prophets/ })).toBeChecked();
  // The link's race is a first pick only: playing another one and coming back to the lobby keeps the player's own.
  await page.getByRole('radio', { name: /^Degens/ }).click();
  await page.getByRole('button', { name: 'Free run' }).click();
  await expect(page.getByText('Duel 1 of 7')).toBeVisible();
  await page.evaluate(() => localStorage.removeItem('ff.run.v1'));
  await page.reload();
  await expect(page.getByRole('radio', { name: /^Degens/ })).toBeChecked();
});

test('"Connect wallet" opens the wallet list in the full app, at a clean address', async ({ page }) => {
  await installTestWallet(page, privateKeyToAccount(generatePrivateKey()), 84532);
  await page.goto('/');
  await page.getByRole('banner').getByRole('button', { name: 'Connect wallet' }).click();
  await expect(page.getByRole('button', { name: /Forkfall Test Wallet/ })).toBeVisible();
  expect(new URL(page.url()).search).toBe('');
  // Someone who signed in before gets their home at /, not the landing page.
  await page.getByRole('button', { name: /Forkfall Test Wallet/ }).click();
  await page.getByRole('button', { name: 'Sign in with wallet' }).click();
  await expect(page.getByRole('heading', { name: 'What are you playing?' })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'What are you playing?' })).toBeVisible();
});

test('the full app still shows the landing page when the game server is down', async ({ page }) => {
  await page.route('**/v1/**', (r) => r.abort());
  await page.goto('/?connect=1');
  await expect(page.getByRole('heading', { level: 1, name: 'Forkfall' })).toBeVisible();
});

test('a selected unit keeps its ring under the pointer, and a Guard shows its shield', async ({ page }) => {
  await page.goto('/');
  const guard = page.locator('.pz-row.foe .gcard').first();
  await expect(guard).toHaveAttribute('aria-label', /Guard/);
  await expect(guard.locator('.gc-guard')).toBeVisible();
  const mine = page.locator('.pz-row.mine .gcard').first();
  await mine.click();
  await mine.hover();
  // --base-2, the ring's blue. A plain hover shadow used to replace it: on phones, for as long as the finger's hover stuck.
  await expect(mine).toHaveCSS('box-shadow', /rgb\(56, 189, 248\)/);
});

test.describe('on a phone', () => {
  const { defaultBrowserType: _, ...pixel } = devices['Pixel 7'];
  test.use(pixel);
  test('the page fits the width, and the puzzle is won by tapping', async ({ page }) => {
    await page.goto('/');
    await win(page, FIRST_PUZZLE);
    await expect(page.getByText('That’s a win.')).toBeVisible();
    for (const path of ['/', '/puzzle', '/run']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBe(page.viewportSize()!.width);
    }
  });
  test('the tab bar sits at the bottom of a short page', async ({ page }) => {
    await installTestWallet(page, privateKeyToAccount(generatePrivateKey()), 84532);
    await page.goto('/?connect=1');
    await page.getByRole('button', { name: /Forkfall Test Wallet/ }).click();
    await page.getByRole('button', { name: 'Sign in with wallet' }).click();
    await page.getByRole('link', { name: 'Decks' }).last().waitFor();
    await page.goto('/collection');
    const bar = page.getByRole('navigation', { name: 'Main' }).last();
    await expect(bar).toBeVisible();
    await expect.poll(async () => { const b = await bar.boundingBox(); return Math.round(b!.y + b!.height); }).toBe(page.viewportSize()!.height);
  });
});
