import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { commitSeed, ForkfallClient, matchSettlementAbi } from '@forkfall/sdk';
import { encodeAbiParameters, encodeErrorResult, encodeEventTopics, HttpRequestError, pad, parseAbiItem, toHex, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { Chain, metricsChain, publicError, refereeSettler, revertReason, type AddressBook, type RefereeSettler } from '../src/chain.ts';
import { createApi } from '../src/http.ts';
import { Lobby } from '../src/lobby.ts';
import { Profiles } from '../src/profiles.ts';
import type { Quests } from '../src/quests.ts';
import { remember } from '../src/remember.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SECRET = 'FAKEKEY123';
const addr = (n: number) => pad(toHex(n), { size: 20 }) as Address;
const book: AddressBook = {
  chainId: 31337, MatchSettlement: addr(1), AgentRegistry: addr(2), HumanRegistry: addr(3), DeckRegistry: addr(4), CardRegistry: addr(5), PackSale: addr(6), Crafting: addr(7),
};

/** A JSON-RPC node that answers what the tests ask for, counts the calls, and can go down like a plan out of quota. */
const rpc = { up: true, season: 4, calls: [] as string[], logs: [] as unknown[], revert: undefined as Hex | undefined };
const node = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const { id, method } = JSON.parse(body) as { id: number; method: string };
    rpc.calls.push(method);
    if (!rpc.up) { res.writeHead(400).end('Monthly capacity limit exceeded.'); return; }
    if (rpc.revert && method === 'eth_call') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: 3, message: 'execution reverted', data: rpc.revert } }));
      return;
    }
    const result = method === 'eth_call' ? pad(toHex(rpc.season)) : method === 'eth_getLogs' ? rpc.logs : method === 'eth_getBlockByNumber' ? { timestamp: '0x64', transactions: [] } : null;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
});

let rpcUrl = '';
const servers: { close(): void }[] = [node];
beforeAll(async () => {
  await new Promise<void>((r) => node.listen(0, '127.0.0.1', r));
  rpcUrl = `http://127.0.0.1:${(node.address() as AddressInfo).port}/v2/${SECRET}`;
});
afterAll(() => { for (const s of servers) s.close(); });
beforeEach(() => {
  Object.assign(rpc, { up: true, season: 4, calls: [], logs: [], revert: undefined });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  return () => { vi.restoreAllMocks(); vi.useRealTimers(); };
});

async function start(settler?: RefereeSettler, quests?: Quests) {
  const chain = new Chain(book, rpcUrl);
  const profiles = new Profiles(join(mkdtempSync(join(tmpdir(), 'forkfall-profiles-')), 'p.json'), (a) => chain.ownedCounts(a));
  const lobby = new Lobby({ chain, house: privateKeyToAccount(generatePrivateKey()), settler });
  const { server } = createApi(lobby, { ratePerSec: 10_000, profiles, quests });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return { chain, lobby, port, url: `http://127.0.0.1:${port}` };
}

const login = (url: string, body: unknown) => fetch(`${url}/v1/auth`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
/** The message to sign for a signature login. */
const ask = async (url: string, address: string) => (await (await fetch(`${url}/v1/auth/nonce?address=${address}`)).json() as { message: string }).message;

describe('when the RPC is down', () => {
  it('answers 503 in plain words, and never with the RPC URL or its key', async () => {
    const { url } = await start();
    rpc.up = false;
    const a = privateKeyToAccount(generatePrivateKey());
    const message = await ask(url, a.address);
    const { token } = await (await login(url, { address: a.address, message, signature: await a.signMessage({ message }) })).json() as { token: string };
    const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const answers = await Promise.all([
      fetch(`${url}/v1/config`), fetch(`${url}/v1/leaderboard`), fetch(`${url}/v1/profile?address=${a.address}`),
      fetch(`${url}/v1/queue`, { method: 'POST', headers: auth, body: JSON.stringify({ mode: 'ranked', race: 'agents', deckId: '0x' + '11'.repeat(32), seedCommit: '0x' + '22'.repeat(32) }) }),
      fetch(`${url}/v1/profile/cosmetics`, { method: 'POST', headers: auth, body: JSON.stringify({ title: 'graduate' }) }),
    ]);
    for (const r of answers) {
      const text = await r.text();
      expect(text, r.url).not.toContain(SECRET);
      expect(text, r.url).not.toContain(new URL(rpcUrl).host);
      expect(r.status, `${r.url} ${text}`).toBe(503);
      expect(text).toContain('can’t reach the blockchain');
    }
    // The log says what happened, without the key either.
    const log = vi.mocked(console.error).mock.calls.map((c) => c.map((x) => (x instanceof Error ? x.message : String(x))).join(' ')).join('\n');
    expect(log).toContain('GET /v1/config failed:');
    expect(log).toContain('Monthly capacity limit exceeded');
    expect(log).not.toContain(SECRET);
  });

  it('keeps showing the season it knew, and picks up a new one once the RPC is back', async () => {
    const { chain, url } = await start();
    await chain.season(); // the startup check reads it
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 120_000 });
    rpc.up = false;
    const config = async () => (await (await fetch(`${url}/v1/config`)).json() as { season: number }).season;
    expect(await config()).toBe(4);
    await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(SECRET);
    rpc.up = true;
    rpc.season = 5;
    vi.setSystemTime(Date.now() + 120_000);
    await config();
    await vi.waitFor(async () => expect(await config()).toBe(5));
  });

  it('waits for the season when nobody asked for hours', async () => {
    const { chain, url } = await start();
    await chain.season();
    rpc.season = 5;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 8 * 3600_000 });
    expect(await (await fetch(`${url}/v1/config`)).json()).toMatchObject({ season: 5 });
  });

  it('makes everyone who comes back after those hours wait for it, not only the first', async () => {
    const { chain } = await start();
    expect(await chain.recentSeason()).toBe(4);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 8 * 3600_000 });
    rpc.season = 5;
    expect(await Promise.all([chain.recentSeason(), chain.recentSeason()])).toEqual([5, 5]);
  });

  it('reads the season once for any number of page loads', async () => {
    const { chain, url } = await start();
    await chain.season();
    rpc.calls = [];
    for (let i = 0; i < 20; i++) expect((await fetch(`${url}/v1/config`)).status).toBe(200);
    expect(rpc.calls).toEqual([]);
  });

  it('keeps the key out of match snapshots when a settlement fails', async () => {
    const chainDown = new HttpRequestError({ url: rpcUrl, body: { method: 'eth_call' }, details: 'Monthly capacity limit exceeded.' });
    expect(chainDown.message).toContain(SECRET); // what viem says
    const { lobby, url } = await start({ isSettled: async () => { throw chainDown; }, settleByReferee: async () => '0x', settle: async () => '0x', refuses: async () => null });
    const [a, b] = [0, 1].map(() => new ForkfallClient(url, privateKeyToAccount(generatePrivateKey())));
    // The queue's agent check needs the chain; the settlement after the match is what fails here.
    vi.spyOn(Chain.prototype, 'isAgent').mockResolvedValue(false);
    await a.connect(); await b.connect();
    await a.queue({ mode: 'casual', race: 'agents' });
    const id = (await b.queue({ mode: 'casual', race: 'degens' })).matchId!;
    await a.reveal(id); await b.reveal(id);
    await a.move(id, await a.state(id), { type: 'concede' });
    await b.signResult(id);
    expect((await lobby.settleDue()).failed).toHaveLength(1);
    const seen = await (await fetch(`${url}/v1/matches/${id}`)).text() + await (await fetch(`${url}/v1/matches`)).text();
    expect(seen).toContain('"state":"failed"');
    expect(seen).not.toContain(SECRET);
    // ...nor from a match saved before errors were cleaned up.
    lobby.get(id).referee = { state: 'failed', attempts: 3, error: chainDown.message };
    expect(await (await fetch(`${url}/v1/matches/${id}`)).text()).not.toContain(SECRET);
  });

  it('says whose signature the contract refuses, and nothing when it can’t ask', async () => {
    const settler = refereeSettler(new Chain(book, rpcUrl), privateKeyToAccount(generatePrivateKey()))!;
    const result = { matchId: pad('0x1'), playerA: addr(8), playerB: addr(9), winner: addr(8), deckA: pad('0x0'), deckB: pad('0x0'), mode: 0, season: 0, turns: 3, logHash: pad('0x2') };
    const ask = () => settler.refuses(result, '0x11', '0x22', '0x33');
    expect(await ask()).toBeNull();
    rpc.revert = encodeErrorResult({ abi: matchSettlementAbi, errorName: 'BadSignature', args: [addr(9)] });
    expect(await ask()).toBe(addr(9));
    rpc.revert = encodeErrorResult({ abi: matchSettlementAbi, errorName: 'AlreadySettled', args: [pad('0x1')] });
    expect(await ask()).toBeNull();
    rpc.up = false;
    await expect(ask()).rejects.toThrow();
  });

  it('cleans any error text, and keeps the part that helps', () => {
    expect(revertReason(new Error(`fetch failed: ${rpcUrl}, giving up`))).toBe('fetch failed: (RPC) giving up');
    expect(publicError(new HttpRequestError({ url: rpcUrl }))).toBe('HTTP request failed.');
    expect(publicError('wss://node.example/v2/abc closed')).toBe('(RPC) closed');
  });
});

describe('requests that must not take the referee down', () => {
  it('answers 400 to an address that isn’t one ("GET //")', async () => {
    const { port, url } = await start();
    const status = await new Promise<string>((resolve, reject) => {
      const s = connect(port, '127.0.0.1', () => s.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
      let out = '';
      s.on('data', (d) => { out += d; }).on('end', () => resolve(out.split('\r\n')[0])).on('error', reject);
    });
    expect(status).toBe('HTTP/1.1 400 Bad Request');
    expect((await fetch(`${url}/v1/cards`)).status).toBe(200);
  });

  it('says nothing about an unexpected error', async () => {
    const { lobby, url } = await start();
    vi.spyOn(lobby, 'list').mockImplementation(() => { throw new Error('ENOENT: /srv/data/secret.json'); });
    const r = await fetch(`${url}/v1/matches`);
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: 'Something went wrong on the game server.' });
  });
});

describe('requests an agent gets wrong', () => {
  it('are answered with what is wrong, not "try again" or a server error', async () => {
    const { url } = await start();
    vi.spyOn(Chain.prototype, 'isAgent').mockResolvedValue(false);
    const a = privateKeyToAccount(generatePrivateKey());
    const message = await ask(url, a.address);
    const { token } = await (await login(url, { address: a.address, message, signature: await a.signMessage({ message }) })).json() as { token: string };
    const seedCommit = '0x' + '22'.repeat(32);
    const send = (path: string, body: unknown) => fetch(`${url}/v1${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    for (const [path, body, says] of [
      ...['0x12', 'abc', 5].map((deckId) => ['/queue', { mode: 'casual', race: 'agents', seedCommit, deckId }, /deckId must be 32 bytes/] as const),
      ['/challenges', { race: 'agents', seedCommit, deckId: '0x1' }, /deckId must be 32 bytes/],
      ['/practice', { race: 'agents', seedCommit, botRace: 'poncho' }, /unknown botRace/],
      ...['constructor', 'toString', ['casual'], 7].map((mode) => ['/queue', { mode, race: 'agents', seedCommit }, /unknown mode/] as const),
      ...['/queue', '/practice', '/challenges'].flatMap((p) => [5, true, {}, ['1'], [{ toString: 1 }]].map((deck) => [p, { mode: 'casual', race: 'agents', seedCommit, deck }, /deck must be a list/] as const)),
      ...['/queue', '/practice', '/challenges'].map((p) => [p, { mode: 'casual', race: 'agents', seedCommit: [seedCommit] }, /seedCommit \(bytes32\) required/] as const),
      ['/challenges', { race: 'agents', seedCommit, to: [addr(9)] }, /to must be an address/],
      ['/auth', { address: [a.address], message, signature: '0x' }, /address required/],
      ...[false, '', 0, 'smart'].map((bot) => ['/practice', { race: 'agents', seedCommit, bot }, /unknown bot/] as const),
      ['/auth', { address: a.address, message: { toString: 1 }, signature: '0x' }, /unknown or stale nonce/],
      ['/auth/session', { nonce: { toString: 1 } }, /unknown or expired nonce/],
      ['/queue', null, /must be a JSON object/],
      ['/auth/session', null, /must be a JSON object/],
    ] as const) {
      const r = await send(path, body);
      const { error } = await r.json() as { error: string };
      expect([r.status, error], `${path} ${JSON.stringify(body)}`).toEqual([400, expect.stringMatching(says)]);
    }
  });

  it('includes a seed share or salt that is no hex string, and a move that is no object', async () => {
    const { url, lobby } = await start();
    vi.spyOn(Chain.prototype, 'isAgent').mockResolvedValue(false);
    const [a, b] = [0, 1].map(() => new ForkfallClient(url, privateKeyToAccount(generatePrivateKey())));
    await a.connect(); await b.connect();
    await a.queue({ mode: 'casual', race: 'agents' });
    const id = (await b.queue({ mode: 'casual', race: 'degens' })).matchId!;
    const token = (a as unknown as { token: string }).token;
    const send = async (path: string, body: unknown) => {
      const r = await fetch(`${url}/v1/matches/${id}/${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return [r.status, await r.json()];
    };
    expect(await send('reveal', { seedShare: 5, deckSalt: '0x11' })).toEqual([400, { error: expect.stringContaining('seedShare must be 32 bytes') }]);
    const [seedShare, deckSalt] = ['0x' + '33'.repeat(32), ['0x11']];
    lobby.matches.get(id)!.players[0].seedCommit = commitSeed(seedShare as Hex);
    expect(await send('reveal', { seedShare, deckSalt })).toEqual([400, { error: 'deckSalt must be hex' }]);
    lobby.matches.get(id)!.phase = 'active';
    for (const signature of [{ r: '0x1', s: '0x1', yParity: 0 }, [1, 2], undefined])
      expect(await send('moves', { seq: 0, action: { type: 'endTurn' }, signature })).toEqual([400, { error: expect.stringContaining('signature must be a hex string') }]);
    for (const action of [undefined, null, 'endTurn'])
      expect(await send('moves', { seq: 0, action, signature: '0x' })).toEqual([400, { error: expect.stringContaining('action must be an object') }]);
  });
});

describe('logging in with a signature', () => {
  it('still works when someone else asks for a nonce with your address in between', async () => {
    const { url } = await start();
    const me = privateKeyToAccount(generatePrivateKey());
    const message = await ask(url, me.address);
    await ask(url, me.address);
    const signature = await me.signMessage({ message });
    expect((await login(url, { address: me.address, message, signature })).status).toBe(200);
    // Once only.
    expect((await login(url, { address: me.address, message, signature })).status).toBe(400);
  });

  it('refuses a nonce issued to another address, a made-up one, an old one and a message with more in it', async () => {
    const { url } = await start();
    const me = privateKeyToAccount(generatePrivateKey()), other = privateKeyToAccount(generatePrivateKey());
    const theirs = await ask(url, other.address), mine = await ask(url, me.address);
    for (const message of [theirs, theirs.replace(other.address, me.address), mine.replace(/[0-9a-f]{24}$/, '0'.repeat(24)), `${mine}\n`, `Send all my cards\n${mine}`]) {
      expect((await login(url, { address: me.address, message, signature: await me.signMessage({ message }) })).status, message).toBe(400);
    }
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 6 * 60_000 });
    expect((await login(url, { address: me.address, message: mine, signature: await me.signMessage({ message: mine }) })).status).toBe(400);
  });
});

describe('chain reads', () => {
  it('asks whether you can be paid until the answer is yes, and never for somebody else’s quests', async () => {
    let answer: boolean | null = null; const asked: string[] = [];
    const quests = { eligibleFor: async (a: string) => { asked.push(a); return answer; }, status: () => ({}), releaseHeld: () => {} } as unknown as Quests;
    const { url } = await start(undefined, quests);
    const me = privateKeyToAccount(generatePrivateKey());
    const message = await ask(url, me.address);
    const { token } = await (await login(url, { address: me.address, message, signature: await me.signMessage({ message }) })).json() as { token: string };
    const mine = async () => (await (await fetch(`${url}/v1/quests`, { headers: { authorization: `Bearer ${token}` } })).json() as { eligible?: boolean | null }).eligible;
    expect(await mine()).toBeNull(); // the read failed
    answer = false;
    expect(await mine()).toBe(false);
    answer = true; // registered as an agent since
    expect(await mine()).toBe(true);
    expect(await mine()).toBe(true);
    expect(asked).toHaveLength(3);
    expect(await (await fetch(`${url}/v1/quests?address=${addr(9)}`)).json()).toEqual({});
    expect(asked).toHaveLength(3);
  });

  it('fetches packs and crafts with one log read', async () => {
    const pack = parseAbiItem('event PackOpened(uint256 indexed packId, address indexed owner, uint256[5] cardIds)');
    const craft = parseAbiItem('event Crafted(address indexed player, uint256 indexed id, uint256 scrapSpent)');
    const log = (address: unknown, topics: unknown, data: Hex, n: number) => ({ address, topics, data, blockNumber: '0x10', blockHash: pad('0x1'), transactionHash: pad('0x2'), transactionIndex: '0x0', logIndex: toHex(n), removed: false });
    rpc.logs = [
      log(book.PackSale, encodeEventTopics({ abi: [pack], args: { packId: 1n, owner: addr(9) } }), encodeAbiParameters([{ type: 'uint256[5]' }], [[1n, 2n, 3n, 4n, 5n]]), 0),
      log(book.Crafting, encodeEventTopics({ abi: [craft], args: { player: addr(8), id: 3n } }), encodeAbiParameters([{ type: 'uint256' }], [40n]), 1),
    ];
    const events = await metricsChain(new Chain(book, rpcUrl))!.events(10, 20);
    expect(events).toEqual([{ kind: 'pack', owner: addr(9), at: 100_000 }, { kind: 'craft', owner: addr(8), at: 100_000 }]);
    expect(rpc.calls.filter((m) => m === 'eth_getLogs')).toHaveLength(1);
  });

  it('remembers an answer for a while, shares a read in progress, and forgets failures, unwanted answers and the oldest keys', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 0 });
    let fail = false; const asked: string[] = [];
    const get = remember(async (k) => { asked.push(k); if (fail) throw new Error('down'); return k + asked.length; }, 1000, { max: 2, keep: (v) => v !== 'a3' });
    expect(await Promise.all([get('a'), get('a')])).toEqual(['a1', 'a1']);
    vi.setSystemTime(999);
    expect(await get('a')).toBe('a1');
    vi.setSystemTime(1000);
    expect(await get('a')).toBe('a2');
    vi.setSystemTime(2000);
    expect(await get('a')).toBe('a3'); // turned down by keep
    expect(await get('a')).toBe('a4');
    fail = true;
    await expect(get('b')).rejects.toThrow('down');
    fail = false;
    expect(await get('b')).toBe('b6');
    await get('c'); // room for two: 'a' goes
    asked.length = 0;
    await get('b'); await get('c'); await get('a');
    expect(asked).toEqual(['a']);
  });
});
