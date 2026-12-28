import { expect, test, type Page } from '@playwright/test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { installTestWallet } from './wallet.ts';

const HUB_CHAIN = 84532; // the off-chain referee signs for Base Sepolia by default

/**
 * On /play: connect the injected test wallet and sign in (one SIWE signature authorizes the in-browser session key).
 * Waits for the Play page itself: the sign-in button is relabelled the moment sign-in starts, long before it ends.
 */
/**
 * End the turn and wait until the referee has moved past it. Waiting for "End turn" to disappear was racy: a quick bot
 * turn hands the turn back before the next check, the button shows again, and the test waited for nothing.
 */
async function endTurn(page: Page) {
  // The header's "Turn N · mode" (the battle log has "Turn N · You" lines too).
  const label = page.locator('span.muted.small').filter({ hasText: /^Turn \d+ ·/ });
  const turn = async () => Number(/Turn (\d+)/.exec((await label.textContent()) ?? '')?.[1] ?? 0);
  const before = await turn();
  await page.getByRole('button', { name: 'End turn' }).click();
  await expect.poll(turn, { timeout: 15_000 }).toBeGreaterThan(before);
}

async function signIn(page: Page) {
  await page.getByRole('button', { name: 'Connect wallet' }).first().click();
  await page.getByRole('button', { name: /Forkfall Test Wallet/ }).click();
  await page.getByRole('button', { name: 'Sign in with wallet' }).click();
  await expect(page.getByRole('button', { name: /vs bot/ })).toBeVisible();
}

test('the tutorial plays to the end without a wallet', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/learn/basics');
  for (let i = 0; i < 300; i++) {
    if (await page.getByText('Match over').isVisible()) break;
    for (const name of ['Next', 'Show me', 'End turn']) {
      const b = page.getByRole('button', { name, exact: true });
      if (await b.isVisible() && await b.isEnabled()) { await b.click(); break; }
    }
    await page.waitForTimeout(150);
  }
  await expect(page.getByText('Match over')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a lesson link loads without the wallet code, and leaving the lesson opens the full app', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const scripts: string[] = [];
  page.on('request', (r) => { if (r.resourceType() === 'script') scripts.push(new URL(r.url()).pathname); });
  await page.goto('/learn/basics');
  await expect(page.getByRole('region', { name: 'Coach' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  // The lighter page (light.html): no wallet stack and not the full app's entry. Without it the score drops ~15 points.
  expect(scripts.filter((u) => /\/assets\/(main|AuthProvider|public|secp256k1|createTransport)-/.test(u))).toEqual([]);
  expect(scripts.some((u) => /\/assets\/light-/.test(u))).toBe(true);
  // ...and nothing beyond what the page declares, whatever the bundler names its chunks.
  const declared = new Set((await (await page.request.get('/learn/basics')).text()).match(/assets\/[^"]+\.js/g)?.map((f) => `/${f}`));
  expect(scripts.filter((u) => !declared.has(u))).toEqual([]);

  await page.getByRole('link', { name: 'All lessons' }).click();
  await expect(page).toHaveURL(/\/learn$/);
  // The full app: the lesson list and the header's wallet button.
  await expect(page.getByRole('link', { name: /The basics/i }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect wallet' }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('the light page file opened by hand goes to the landing page once, instead of reloading forever', async ({ page }) => {
  let loads = 0;
  page.on('load', () => loads++);
  await page.goto('/light.html');
  await expect(page).toHaveURL(/:\d+\/$/);
  await expect(page.getByRole('link', { name: 'Learn in 3 minutes' })).toBeVisible();
  await page.waitForTimeout(1500);
  expect(loads).toBeLessThanOrEqual(2);
});

test('sign in with a browser wallet, play the house bot, sign the result and verify the replay', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const account = privateKeyToAccount(generatePrivateKey());
  const wallet = await installTestWallet(page, account, HUB_CHAIN);

  await page.goto('/play');
  await signIn(page);
  expect(wallet.signed).toEqual(['personal_sign']); // the one wallet signature for the session

  // Practice is the default tab; start a match against the bot.
  await page.getByRole('button', { name: /vs bot/ }).click();
  await page.waitForURL(/\/match\/0x[0-9a-f]{64}/);
  const matchId = page.url().split('/match/')[1];

  // Play two turns (each move is signed silently by the session key), then concede.
  for (let turns = 0; turns < 2; turns++) {
    await page.getByRole('button', { name: 'End turn' }).waitFor({ state: 'visible', timeout: 30_000 });
    await endTurn(page);
  }
  await page.getByRole('button', { name: 'Concede', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Concede', exact: true }).click();
  await expect(page.getByText('Conceded')).toBeVisible();

  // Match results are signed by the wallet itself (EIP-712), not the session key.
  await page.getByRole('button', { name: 'Sign result' }).click();
  await expect(page.getByText(/Both players signed/)).toBeVisible();
  expect(wallet.signed).toEqual(['personal_sign', 'eth_signTypedData_v4']);

  // The replay re-runs the public log in the browser and checks every signature.
  await page.goto(`/matches/${matchId}`);
  const verify = page.locator('.verify');
  await expect(verify.getByText('Seed reveals match both commitments')).toBeVisible();
  await expect(verify.locator('li.ok')).toHaveCount(4);
  await expect(verify.locator('li.bad')).toHaveCount(0);
  await expect(verify.getByText(/moves signed by the player or their session key/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('a session survives a reload without asking the wallet again', async ({ page }) => {
  const account = privateKeyToAccount(generatePrivateKey());
  const wallet = await installTestWallet(page, account, HUB_CHAIN);
  await page.goto('/play');
  await signIn(page);
  await page.reload();
  await expect(page.getByRole('button', { name: /vs bot/ })).toBeVisible();
  expect(wallet.signed).toEqual(['personal_sign']);
});

test('a concede lands even when the page lags behind the bot', async ({ page }) => {
  const account = privateKeyToAccount(generatePrivateKey());
  await installTestWallet(page, account, HUB_CHAIN);
  await page.goto('/play');
  await signIn(page);
  await page.getByRole('button', { name: /vs bot/ }).click();
  await page.waitForURL(/\/match\/0x[0-9a-f]{64}/);
  // A slow connection: the event log arrives 1.5 s late, so the board view trails the bot's moves.
  await page.route(/\/events/, async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.continue(); });
  await endTurn(page);
  // Concede in the bot's turn, before this page has caught up with its moves.
  await page.getByRole('button', { name: 'Concede', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Concede', exact: true }).click();
  await expect(page.getByText('Conceded')).toBeVisible();

  // Play again: a refusal says why and stays here; then another match starts, set up like this one.
  const old = page.url();
  await page.route(/\/practice$/, (r) => r.fulfill({ status: 429, json: { error: 'slow down' } }), { times: 1 });
  await page.getByRole('button', { name: 'Play again' }).click();
  await expect(page.locator('.result-actions [role=alert]')).toBeVisible();
  expect(page.url()).toBe(old);
  await page.getByRole('button', { name: 'Play again' }).click();
  await page.waitForURL((u) => /\/match\/0x[0-9a-f]{64}/.test(u.href) && u.href !== old);
  await expect(page.getByRole('button', { name: 'Concede', exact: true }).first()).toBeVisible();
});

test('a match both have signed keeps its settle button when the referee tried and failed', async ({ page }) => {
  const wallet = privateKeyToAccount(generatePrivateKey());
  await installTestWallet(page, wallet, HUB_CHAIN);
  // As a referee with contracts would answer. No chain is there to read from, and the row doesn't need one.
  await page.route((url) => url.hostname !== '127.0.0.1', (r) => r.abort());
  await page.route('**/v1/config', async (r) => {
    const config = await (await r.fetch()).json() as object;
    await r.fulfill({ json: { ...config, onchain: true, contracts: { MatchSettlement: `0x${'1'.repeat(40)}` } } });
  });
  const match = (n: number, over: object) => ({
    matchId: `0x${String(n).repeat(64)}`, mode: 'casual', phase: 'ended', turn: 9, season: 0, createdAt: Date.now() - n * 1e6, endedAt: Date.now() - n * 1e6, endReason: 'treasury', practice: false,
    players: [{ address: wallet.address, race: 'agents', agent: false, deckId: '0x' }, { address: `0x${'2'.repeat(40)}`, race: 'degens', agent: false, deckId: '0x' }],
    winner: wallet.address, referee: { state: 'failed', error: 'no gas', willRetry: false }, ...over,
  });
  await page.route('**/v1/matches?*', (r) => r.fulfill({ json: { matches: [
    match(1, { resultSigned: [true, true], settlement: 'ready' }),
    match(2, { resultSigned: [true, false], settlement: 'referee' }),
    match(3, { resultSigned: [true, true], settlement: 'ready', mode: 'league' }), // refunded: the contract takes no result any more
  ] } }));
  await page.goto('/play');
  await signIn(page);
  await page.goto('/matches');
  const rows = page.locator('.match-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.first().getByRole('button', { name: 'Settle on-chain' })).toBeVisible();
  for (const n of [1, 2]) await expect(rows.nth(n).getByText('Referee couldn’t settle')).toBeVisible();
});
