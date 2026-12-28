import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { encodeErrorResult, getContractError, RawContractError, recoverTypedDataAddress, type Address, type Hex } from 'viem';
import { ForkfallClient, runMatch, RESULT_TYPES, MOVE_TYPES, actionHash, agentLeagueAbi, commitSeed, matchSettlementAbi, replayLog, verifyMoveSignatures, ZERO32, type MatchLog } from '@forkfall/sdk';
import { Chain, revertReason } from '../src/chain.ts';
import { createApi } from '../src/http.ts';
import { Lobby } from '../src/lobby.ts';

let clock = 1_000_000;
const lobby = new Lobby({
  chain: new Chain(null),
  house: privateKeyToAccount(generatePrivateKey()),
  now: () => clock,
});
const { server } = createApi(lobby, { ratePerSec: 10_000 });
let url = '';

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const newClient = () => new ForkfallClient(url, privateKeyToAccount(generatePrivateKey()));

describe('referee server', () => {
  it('two agents queue, play a full signed match and co-sign the result', async () => {
    const a = newClient();
    const b = newClient();
    await a.connect({ agent: true });
    await b.connect({ agent: true });
    expect((await a.queue({ mode: 'ranked', race: 'agents' })).status).toBe('queued');
    const qb = await b.queue({ mode: 'ranked', race: 'degens' });
    expect(qb.status).toBe('matched');
    const qa = await a.queueStatus();
    expect(qa.matchId).toBe(qb.matchId);

    const [ea, eb] = await Promise.all([runMatch(a, qb.matchId!, { pollMs: 5 }), runMatch(b, qb.matchId!, { pollMs: 5 })]);
    expect(ea.phase).toBe('ended');
    expect(eb.view!.winner).not.toBeNull();

    const settle = await a.settlement(qb.matchId!) as any;
    expect(settle.byReferee).toBe(false);
    const signerA = await recoverTypedDataAddress({
      domain: settle.domain, types: RESULT_TYPES, primaryType: 'MatchResult', message: settle.result, signature: settle.sigA,
    });
    expect(signerA).toBe(a.address);

    // Full log is public after the match and every move signature verifies against the hash chain.
    const log = await a.log(qb.matchId!) as any;
    expect(log.moves.length).toBeGreaterThan(5);
    let prev: Hex = ZERO32;
    for (const mv of log.moves.slice(0, 5)) {
      const signer = await recoverTypedDataAddress({
        domain: settle.domain, types: MOVE_TYPES, primaryType: 'Move',
        message: { matchId: qb.matchId!, seq: mv.seq, prevHash: prev, actionHash: actionHash(mv.action) },
        signature: mv.signature,
      });
      expect([a.address, b.address]).toContain(signer);
      prev = mv.head;
    }
  });

  it('keeps playing the other matches when the house can’t sign for one of them', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const house = privateKeyToAccount(generatePrivateKey());
    const own = new Lobby({ chain: new Chain(null), house, now: () => clock });
    const matches = await Promise.all([0, 1].map(async (i) => {
      const player = privateKeyToAccount(generatePrivateKey()).address;
      const seedShare = `0x${String(i + 1).repeat(64)}` as Hex;
      const { matchId } = await own.practice(player, { race: 'agents', seedCommit: commitSeed(seedShare) }, false);
      own.reveal(player, matchId, seedShare, '0x11');
      return own.get(matchId);
    }));
    // No such mode: its result can't be signed. (A match made with the mode "constructor" used to end the process here.)
    matches[0].mode = 'constructor' as never;
    clock += 3 * 200_000; // the house and the player both run out of time, again and again, until the match is forfeit
    for (let i = 0; i < 8 && matches[0].phase !== 'ended'; i++) { own.tick(); clock += 200_000; }
    expect(matches.map((m) => m.phase)).toEqual(['ended', 'ended']);
    await vi.waitFor(() => expect(log).toHaveBeenCalled());
    matches[1].refereeSig = undefined; // as after a restart that came before the signature
    await own.stepBots(); await own.stepBots();
    expect(matches[1].refereeSig).toMatch(/^0x/);
    expect(log).toHaveBeenCalledTimes(1); // not once per step
    log.mockRestore();
  });

  it('keeps every other clock running when one match fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const own = new Lobby({ chain: new Chain(null), house: privateKeyToAccount(generatePrivateKey()), now: () => clock });
    const [broken, fine] = await Promise.all([0, 1].map(async () => {
      const seedCommit = commitSeed(`0x${'44'.repeat(32)}`);
      return own.get((await own.practice(privateKeyToAccount(generatePrivateKey()).address, { race: 'agents', seedCommit }, false)).matchId);
    }));
    Object.assign(broken, { phase: 'active', state: undefined });
    clock += 10 * 60_000;
    own.tick(); own.tick();
    expect(fine.phase).toBe('cancelled'); // nobody revealed
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it('practice vs house bot plays to completion', async () => {
    const c = newClient();
    await c.connect();
    const matchId = await c.practice({ race: 'brokers', botRace: 'prophets' });
    const loop = runMatch(c, matchId, { pollMs: 5 });
    for (let i = 0; i < 2000 && lobby.get(matchId).phase !== 'ended'; i++) {
      await lobby.stepBots();
      await new Promise((r) => setTimeout(r, 2));
    }
    const end = await loop;
    expect(end.phase).toBe('ended');
    await lobby.stepBots(); // house co-signs
    const s = await c.settlement(matchId) as any;
    expect(s.sigA && s.sigB).toBeTruthy();
  });

  it('rejects forged move signatures, stale seq and out-of-turn moves', async () => {
    const a = newClient(); const b = newClient();
    await a.connect(); await b.connect();
    await a.queue({ mode: 'casual', race: 'agents' });
    const { matchId } = await b.queue({ mode: 'casual', race: 'brokers' });
    await a.reveal(matchId!); await b.reveal(matchId!);
    const snapA = await a.state(matchId!);
    const mover = snapA.view!.active === snapA.seat ? a : b;
    const other = mover === a ? b : a;
    const snap = await mover.state(matchId!);
    await expect(other.move(matchId!, snap, { type: 'endTurn' })).rejects.toThrow(/not your turn/);
    await expect(mover.move(matchId!, { ...snap, seq: 7 }, { type: 'endTurn' })).rejects.toThrow(/stale seq/);
    // signature by a different key
    const forged = await other.account.signTypedData({
      domain: mover.config!.domain, types: MOVE_TYPES, primaryType: 'Move',
      message: { matchId: matchId!, seq: snap.seq, prevHash: snap.head, actionHash: actionHash({ type: 'endTurn' }) },
    });
    const res = await fetch(`${url}/v1/matches/${matchId}/moves`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${mover.token}` },
      body: JSON.stringify({ seq: snap.seq, action: { type: 'endTurn' }, signature: forged }),
    });
    expect(res.status).toBe(401);
    // opponent's hand is hidden
    expect(snap.view!.hand.length).toBeGreaterThan(0);
    const oppSeat = snap.seat === 0 ? 1 : 0;
    expect(snap.view!.players[oppSeat]).not.toHaveProperty('hand');
  });

  it('timer auto-ends turns and forfeits after repeated timeouts', async () => {
    const a = newClient(); const b = newClient();
    await a.connect(); await b.connect();
    await a.queue({ mode: 'casual', race: 'agents' });
    const { matchId } = await b.queue({ mode: 'casual', race: 'degens' });
    await a.reveal(matchId!); await b.reveal(matchId!);
    const m = lobby.get(matchId!);
    const idle = m.state!.active;
    // Idle player's turns time out; the active opponent just ends turns.
    for (let i = 0; i < 10 && m.phase === 'active'; i++) {
      if (m.state!.active === idle) { clock += 200_000; lobby.tick(); }
      else {
        const c = m.players[m.state!.active].address === a.address ? a : b;
        await c.move(matchId!, await c.state(matchId!), { type: 'endTurn' });
      }
    }
    expect(m.phase).toBe('ended');
    expect(m.state!.endReason).toBe('timeout');
    expect(m.state!.winner).toBe(idle === 0 ? 1 : 0);
  });

  it('drops queue entries whose client stopped polling, and reports cancelled matches', async () => {
    const ghost = newClient(); const live = newClient(); const late = newClient();
    await ghost.connect(); await live.connect(); await late.connect();
    await ghost.queue({ mode: 'human', race: 'agents' });
    clock += 31_000; // ghost never polls again
    const r = await live.queue({ mode: 'human', race: 'brokers' });
    expect(r.status).toBe('queued');
    expect((await ghost.queueStatus()).status).toBe('idle');
    // A real pairing whose second player never reveals is cancelled after 60 s.
    const { matchId } = await late.queue({ mode: 'human', race: 'degens' });
    expect(matchId).toBeTruthy();
    await live.reveal(matchId!);
    clock += 61_000;
    lobby.tick();
    expect((await live.state(matchId!)).phase).toBe('cancelled');
  });

  it('requires auth and a seed commitment', async () => {
    const r = await fetch(`${url}/v1/queue`, { method: 'POST', body: '{}' });
    expect(r.status).toBe(401);
    const c = newClient(); await c.connect();
    const r2 = await fetch(`${url}/v1/queue`, {
      method: 'POST', headers: { authorization: `Bearer ${c.token}` }, body: JSON.stringify({ mode: 'casual', race: 'agents' }),
    });
    expect(r2.status).toBe(400);
  });
});

describe('match history, replay and archive', () => {
  async function playRanked() {
    const a = newClient(); const b = newClient();
    await a.connect({ agent: true }); await b.connect({ agent: true });
    await a.queue({ mode: 'ranked', race: 'prophets' });
    const { matchId } = await b.queue({ mode: 'ranked', race: 'brokers' });
    await Promise.all([runMatch(a, matchId!, { pollMs: 5 }), runMatch(b, matchId!, { pollMs: 5 })]);
    await lobby.stepBots(); // referee co-signature
    return { a, b, matchId: matchId! };
  }

  it('replays the public log to the signed result and verifies every move signature', async () => {
    const { a, b, matchId } = await playRanked();
    const log = await a.log(matchId);
    const r = replayLog(log);
    expect(r.checks).toMatchObject({ seeds: { ok: true }, chain: { ok: true }, outcome: { ok: true } });
    expect(r.frames.length).toBe(log.moves.length + 1);
    const sigs = await verifyMoveSignatures(log);
    expect(sigs).toEqual({ verified: log.moves.length, forced: 0, unchecked: 0, failed: [] });

    // Tampering with any move breaks the chain; a fake seed share breaks the commitment.
    const i = log.moves.findIndex((m) => m.action.type !== 'endTurn');
    const forged: MatchLog = structuredClone(log);
    forged.moves[i].action = { type: 'endTurn' };
    expect(replayLog(forged).checks.chain.ok).toBe(false);
    const badSeed: MatchLog = structuredClone(log);
    badSeed.players[0].seedShare = ZERO32;
    expect(replayLog(badSeed).ok).toBe(false);

    // History: both players see it, ready to settle; the leaderboard counts it for the season.
    const mine = (await b.matches({ player: b.address })).matches;
    expect(mine[0]).toMatchObject({ matchId, mode: 'ranked', phase: 'ended', settlement: 'ready', resultSigned: [true, true], practice: false });
    expect((await a.matches({ player: newClient().address })).matches).toEqual([]);
    const lb = await a.leaderboard();
    expect(lb.season).toBe(lobby.get(matchId).season);
    expect(lb.rows.some((x) => x.address === a.address)).toBe(true);
  });

  it('replays timeout forfeits and restores archived matches into a fresh referee', async () => {
    const a = newClient(); const b = newClient();
    await a.connect(); await b.connect();
    await a.queue({ mode: 'casual', race: 'agents' });
    const { matchId } = await b.queue({ mode: 'casual', race: 'degens' });
    await a.reveal(matchId!); await b.reveal(matchId!);
    const m = lobby.get(matchId!);
    const idle = m.state!.active;
    for (let i = 0; i < 10 && m.phase === 'active'; i++) {
      if (m.state!.active === idle) { clock += 200_000; lobby.tick(); }
      else {
        const c = m.players[m.state!.active].address === a.address ? a : b;
        await c.move(matchId!, await c.state(matchId!), { type: 'endTurn' });
      }
    }
    const log = await a.log(matchId!);
    const r = replayLog(log);
    expect(r.ok).toBe(true);
    expect(r.final.endReason).toBe('timeout');
    expect((await verifyMoveSignatures(log)).forced).toBeGreaterThan(0);

    await a.signResult(matchId!); await b.signResult(matchId!);
    const rec = JSON.parse(JSON.stringify(lobby.archive(matchId!)));
    const fresh = new Lobby({ chain: new Chain(null), house: privateKeyToAccount(generatePrivateKey()), now: () => clock });
    expect(fresh.restore(rec)).toBe(true);
    expect(fresh.list(a.address)[0]).toMatchObject({ matchId, phase: 'ended', settlement: 'ready', endReason: 'timeout' });
    expect(fresh.settlement(matchId!)).toEqual(lobby.settlement(matchId!));
    expect(fresh.snapshot(fresh.get(matchId!), a.address).view!.winner).toBe(m.state!.winner);

    // A log from another deployment, or one that doesn't replay, is refused.
    const other = new Lobby({ chain: new Chain(null, undefined, 84532), house: privateKeyToAccount(generatePrivateKey()) });
    expect(other.restore(rec)).toBe(false);
    rec.log.matchId = ZERO32;
    expect(new Lobby({ chain: new Chain(null), house: privateKeyToAccount(generatePrivateKey()) }).restore(rec)).toBe(false);
  });
});

describe('referee auto-settlement', () => {
  const calls: { matchId: Hex; winnerSig: Hex }[] = [];
  const onchain = new Set<Hex>();
  const looked: Address[] = [];
  const asked: Hex[] = [];
  const smart = new Set<Address>();
  let rpcDown = false;
  let failNext = 0;
  let t = 5_000_000;
  const settler = {
    isSettled: async (id: Hex) => { asked.push(id); return onchain.has(id); },
    settleByReferee: async (r: { matchId: Hex }, winnerSig: Hex) => {
      calls.push({ matchId: r.matchId, winnerSig });
      if (failNext > 0) { failNext--; throw new Error('InvalidDeck(0xabc)'); }
      onchain.add(r.matchId);
      return ('0x' + 'ab'.repeat(32)) as Hex;
    },
    settle: async (r: { matchId: Hex }) => { onchain.add(r.matchId); return ('0x' + 'cd'.repeat(32)) as Hex; },
    hasCode: async (a: Address) => { if (rpcDown) throw new Error('down'); looked.push(a); return smart.has(a); },
  };
  const lob = new Lobby({ chain: new Chain(null), house: privateKeyToAccount(generatePrivateKey()), now: () => t, settler, resultGraceSeconds: 600 });
  const api = createApi(lob, { ratePerSec: 10_000 });
  let base = '';
  beforeAll(async () => {
    await new Promise<void>((r) => api.server.listen(0, r));
    base = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
  });
  afterAll(() => api.server.close());
  const client = () => new ForkfallClient(base, privateKeyToAccount(generatePrivateKey()));

  /** a concedes to b; only the players listed in `sign` co-sign the result. */
  async function concededMatch(sign: ('a' | 'b')[]) {
    const a = client(); const b = client();
    await a.connect(); await b.connect();
    await a.queue({ mode: 'casual', race: 'agents' });
    const { matchId } = await b.queue({ mode: 'casual', race: 'degens' });
    await a.reveal(matchId!); await b.reveal(matchId!);
    await a.move(matchId!, await a.state(matchId!), { type: 'concede' });
    for (const who of sign) await (who === 'a' ? a : b).signResult(matchId!);
    return { a, b, matchId: matchId! };
  }

  it('settles with the winner signature as soon as a conceded match is signed by the winner', async () => {
    const { a, b, matchId } = await concededMatch(['b']);
    const before = (await a.matches({ player: a.address })).matches[0];
    expect(before.refereeAt).toBe(lob.get(matchId).endedAt);
    expect(before.settlement).toBe('referee');
    const r = await lob.settleDue();
    expect(r.settled).toContain(matchId);
    expect(calls.at(-1)).toEqual({ matchId, winnerSig: lob.get(matchId).players[1].resultSig });
    const after = (await a.state(matchId));
    expect(after.referee).toMatchObject({ state: 'settled', tx: '0x' + 'ab'.repeat(32) });
    // Idempotent: never submitted twice.
    const n = calls.length;
    await lob.settleDue();
    expect(calls.length).toBe(n);
    expect(b.address).toBeTruthy();
  });

  it('waits out the grace period for a normal ending, and leaves fully signed or unsigned results alone', async () => {
    const normal = await concededMatch(['b']);
    const m = lob.get(normal.matchId);
    m.state = { ...m.state!, endReason: 'treasury' }; // as if the Treasury ran dry: the loser gets the grace period
    const signedByBoth = await concededMatch(['a', 'b']);
    const unsigned = await concededMatch([]);
    const n = calls.length;
    await lob.settleDue();
    expect(calls.length).toBe(n);
    t += 600_001;
    const r = await lob.settleDue();
    expect(r.settled).toEqual([normal.matchId]);
    expect(lob.get(signedByBoth.matchId).referee).toBeUndefined();
    expect(lob.get(unsigned.matchId).referee).toBeUndefined();
  });

  it('keeps a result signature the way the contract takes it, however it was written', async () => {
    const { a, matchId } = await concededMatch([]);
    const { result, domain } = lob.resultFor(matchId);
    const sig = await (a as unknown as { account: { signTypedData(x: unknown): Promise<Hex> } }).account
      .signTypedData({ domain, types: RESULT_TYPES, primaryType: 'MatchResult', message: { ...result } });
    const [r, s, v] = [sig.slice(2, 66), sig.slice(66, 130), sig.slice(130)];
    const twin = (0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n - BigInt(`0x${s}`)).toString(16).padStart(64, '0');
    const token = (a as unknown as { token: string }).token;
    const post = async (signature: unknown) => {
      lob.get(matchId).players[0].resultSig = undefined;
      const res = await fetch(`${base}/v1/matches/${matchId}/result`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ signature }) });
      return [res.status, lob.get(matchId).players[0].resultSig];
    };
    expect(await post(sig)).toEqual([200, sig]);
    // v as 0 or 1, and the twin signature with the high s: valid to viem, refused by OpenZeppelin's ECDSA.
    expect(await post(`0x${r}${s}${v === '1b' ? '00' : '01'}`)).toEqual([200, sig]);
    expect(await post(`0x${r}${twin}${v === '1b' ? '1c' : '1b'}`)).toEqual([200, sig]);
    // No hex at all: viem reads these too, but the winner could never send them to the contract.
    const bytes = [...Buffer.from(sig.slice(2), 'hex')];
    for (const odd of [bytes, { r: `0x${r}`, s: `0x${s}`, yParity: v === '1b' ? 0 : 1 }, [sig], `${sig}0`, '', null]) expect(await post(odd)).toEqual([400, undefined]);
    expect(await post(`0x${r}${s}`)).toEqual([401, undefined]);
  });

  it('leaves a match both signed to its players, unless the loser’s wallet can change its mind', async () => {
    const { a, b, matchId } = await concededMatch(['a', 'b']);
    const m = lob.get(matchId);
    looked.length = 0;
    smart.add(b.address); // the winner's own wallet doesn't matter
    await lob.settleDue();
    expect(looked).not.toContain(a.address);
    // Looked at after 10, 20 and 40 minutes, not at every step in between.
    for (let i = 0; i < 9; i++) { t += 300_000; await lob.settleDue(); await lob.settleDue(); }
    expect(looked.filter((x) => x === a.address)).toHaveLength(3);
    expect(m.referee).toBeUndefined();
    // The loser's wallet gets code. A failed look is repeated a minute later, not after another doubling.
    smart.add(a.address);
    rpcDown = true;
    t += 40 * 60_000;
    await lob.settleDue();
    rpcDown = false;
    failNext = 1;
    t += 60_000;
    expect((await lob.settleDue()).failed.map((f) => f.matchId)).toEqual([matchId]);
    // Neither dropping the code nor signing again undoes it.
    smart.clear();
    await a.signResult(matchId);
    t += 60_001;
    expect((await lob.settleDue()).settled).toEqual([matchId]);
    expect(calls.at(-1)).toEqual({ matchId, winnerSig: m.players[1].resultSig });
  });

  it('settles for a loser whose smart wallet doesn’t exist yet, and stops looking at the others after a week', async () => {
    const [undeployed, plain, done] = [await concededMatch(['a', 'b']), await concededMatch(['a', 'b']), await concededMatch(['a', 'b'])];
    lob.get(undeployed.matchId).players[0].resultSig = `0x${'11'.repeat(300)}${'6492'.repeat(16)}`; // no code yet, and no ordinary signature
    onchain.add(done.matchId); // by its players
    const settled = [];
    looked.length = 0;
    asked.length = 0;
    for (let h = 0; h < 10 * 24; h++) { t += 3600_000; settled.push(...(await lob.settleDue()).settled); }
    expect(settled).toEqual([undeployed.matchId]);
    // 1, 2, 4, 8, 16 and 32 hours, then daily up to a week.
    expect(looked.filter((x) => x === plain.a.address)).toHaveLength(11);
    expect(asked.filter((x) => x === done.matchId)).toHaveLength(1);
  });

  it('retries a failed settlement with backoff, then gives up after 3 attempts', async () => {
    const { a, matchId } = await concededMatch(['b']);
    failNext = 1;
    expect((await lob.settleDue()).failed).toEqual([{ matchId, error: 'InvalidDeck(0xabc)' }]);
    expect((await a.state(matchId)).referee).toMatchObject({ state: 'failed', error: 'InvalidDeck(0xabc)', willRetry: true });
    const n = calls.length;
    await lob.settleDue(); // backoff not over yet
    expect(calls.length).toBe(n);
    t += 61_000;
    expect((await lob.settleDue()).settled).toEqual([matchId]);

    const stuck = await concededMatch(['b']);
    failNext = 3;
    for (let i = 0; i < 5; i++) { await lob.settleDue(); t += 10 * 60_000; }
    expect(lob.get(stuck.matchId).referee).toMatchObject({ state: 'failed', attempts: 3, retryAt: undefined });
    expect((await a.matches({ player: stuck.a.address })).matches[0].referee).toMatchObject({ state: 'failed', willRetry: false });
  });

  it('skips settlement already on-chain and practice games against the house bot', async () => {
    const { matchId } = await concededMatch(['b']);
    onchain.add(matchId);
    const n = calls.length;
    expect((await lob.settleDue()).settled).toEqual([matchId]);
    expect(calls.length).toBe(n); // marked settled without a transaction
    expect(lob.get(matchId).referee).toMatchObject({ state: 'settled' });
    expect(lob.get(matchId).referee!.tx).toBeUndefined();

    const c = client();
    await c.connect();
    const practice = await c.practice({ race: 'brokers', botRace: 'prophets' });
    await c.reveal(practice);
    await c.move(practice, await c.state(practice), { type: 'concede' });
    await lob.stepBots(); // house bot (the winner) co-signs
    await lob.settleDue();
    expect(lob.get(practice).referee).toBeUndefined();
    expect((await c.state(practice)).refereeAt).toBeUndefined();
  });
});

describe('card metadata routes', () => {
  it('serves ERC-1155 metadata by hex or decimal id, card images and collection metadata', async () => {
    const hex = (12).toString(16).padStart(64, '0');
    const m = await (await fetch(`${url}/metadata/cards/${hex}.json`)).json();
    expect(m.name).toBe('Oracle Guard');
    expect(m.image).toBe(`${url}/metadata/images/12.svg`);
    const starter = await (await fetch(`${url}/metadata/cards/10012.json`)).json();
    expect(starter.name).toBe('Oracle Guard (Starter)');
    const img = await fetch(`${url}/metadata/images/10012.svg`);
    expect(img.headers.get('content-type')).toBe('image/svg+xml');
    expect(await img.text()).toContain('STARTER · SOULBOUND');
    expect((await (await fetch(`${url}/metadata/contract.json`)).json()).name).toContain('Forkfall');
    expect((await fetch(`${url}/metadata/cards/10008.json`)).status).toBe(404); // no Legendary starter copy
    expect((await fetch(`${url}/metadata/cards/999.json`)).status).toBe(404);
  });
});

const ZERO_ADDRESS = ('0x' + '0'.repeat(40)) as Address;

describe('Agent League queue', () => {
  const operators = new Map<string, Address>();
  const balances = new Map<string, bigint>();
  const started: string[] = [];
  let failStart = false;
  let weekPublished = false;
  const settledWins: Hex[] = [];
  const settledDraws: Hex[] = [];
  const cancelled: Hex[] = [];
  const league = {
    entryFee: async () => 500_000n,
    currentWeek: async () => 3,
    balanceOf: async (a: Address) => balances.get(a.toLowerCase()) ?? 0n,
    operatorOf: async (a: Address) => operators.get(a.toLowerCase()) ?? ('0x' + '0'.repeat(40)) as Address,
    start: async (id: Hex) => { await new Promise((r) => setTimeout(r, 5)); if (failStart) throw new Error('InsufficientBalance'); started.push(id); return ('0x' + 'ee'.repeat(32)) as Hex; },
    started: async (id: Hex) => started.includes(id),
    cancel: async (id: Hex) => { cancelled.push(id); return ('0x' + '00'.repeat(32)) as Hex; },
    info: async () => ({ enabled: true }) as never,
  };
  const settler = {
    isSettled: async () => false,
    // A win is settled with the winner's signature, also when the loser signed: a loss never depends on the loser.
    settle: async (r: { matchId: Hex; winner: Address }) => {
      if (r.winner !== ZERO_ADDRESS) throw new Error('only draws need both signatures');
      settledDraws.push(r.matchId);
      return ('0x' + 'cd'.repeat(32)) as Hex;
    },
    settleByReferee: async (r: { matchId: Hex }) => {
      if (weekPublished) {
        // As the chain reports it: AgentLeague's revert bubbles up through MatchSettlement.
        const data = encodeErrorResult({ abi: agentLeagueAbi, errorName: 'ResultsClosed', args: [3] });
        const e = getContractError(new RawContractError({ data }), { abi: matchSettlementAbi, functionName: 'settleByReferee', args: [], address: ZERO_ADDRESS });
        throw new Error(revertReason(e));
      }
      settledWins.push(r.matchId);
      return ('0x' + 'cd'.repeat(32)) as Hex;
    },
    hasCode: async () => false,
  };
  const lob = new Lobby({ chain: new Chain(null), house: privateKeyToAccount(generatePrivateKey()), league, settler, leagueRecheckMs: 0 });
  const api = createApi(lob, { ratePerSec: 10_000 });
  let base = '';
  beforeAll(async () => {
    await new Promise<void>((r) => api.server.listen(0, r));
    base = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
  });
  afterAll(() => api.server.close());
  const agent = async (operator: Address, funded = true) => {
    const c = new ForkfallClient(base, privateKeyToAccount(generatePrivateKey()));
    await c.connect({ agent: true });
    operators.set(c.address.toLowerCase(), operator);
    if (funded) balances.set(c.address.toLowerCase(), 5_000_000n);
    return c;
  };
  const opA = privateKeyToAccount(generatePrivateKey()).address;
  const opB = privateKeyToAccount(generatePrivateKey()).address;

  it('admits only funded registered agents', async () => {
    const human = new ForkfallClient(base, privateKeyToAccount(generatePrivateKey()));
    await human.connect();
    await expect(human.queue({ mode: 'league', race: 'agents' })).rejects.toThrow(/registered agents/);
    const broke = await agent(opA, false);
    await expect(broke.queue({ mode: 'league', race: 'agents' })).rejects.toThrow(/402|deposit at least 0.5 tUSDC/);
    const off = new Lobby({ chain: new Chain(null), house: privateKeyToAccount(generatePrivateKey()) });
    await expect(off.enqueue(broke.address, { mode: 'league', race: 'agents', seedCommit: ('0x' + '11'.repeat(32)) as Hex }, true)).rejects.toThrow(/not available/);
  });

  it('never pairs agents of the same operator, charges at start, and the referee settles signed results', async () => {
    const a1 = await agent(opA);
    const a2 = await agent(opA); // same operator
    const b1 = await agent(opB);
    expect((await a1.queue({ mode: 'league', race: 'agents' })).status).toBe('queued');
    expect((await a2.queue({ mode: 'league', race: 'brokers' })).status).toBe('queued'); // not paired with a1
    const q = await b1.queue({ mode: 'league', race: 'degens' });
    expect(q.status).toBe('matched');
    const m = lob.get(q.matchId!);
    expect(m.players.map((p) => p.address)).toContain(a1.address);
    expect(m.season).toBe(3); // league week

    // Both reveal: nothing starts until the entry fees are charged on-chain.
    await a1.reveal(q.matchId!); await b1.reveal(q.matchId!);
    expect(m.phase).toBe('reveal');
    for (let i = 0; i < 50 && m.phase === 'reveal'; i++) await new Promise((r) => setTimeout(r, 5));
    expect(m.phase).toBe('active');
    expect(started).toEqual([q.matchId]);
    expect(m.league).toMatchObject({ state: 'charged' });

    await Promise.all([runMatch(a1, q.matchId!, { pollMs: 5 }), runMatch(b1, q.matchId!, { pollMs: 5 })]);
    await lob.stepBots(); // referee co-signature
    expect(m.result!.mode).toBe(3);
    const r = await lob.settleDue();
    expect(r.settled).toEqual([q.matchId]);
    expect(settledWins).toEqual([q.matchId]);
    await a2.leaveQueue(); // still waiting: no other operator was queued
  });

  it('refunds a finished match whose week closed before its result landed, without retrying', async () => {
    const x = await agent(opA);
    const y = await agent(opB);
    await x.queue({ mode: 'league', race: 'agents' });
    const q = await y.queue({ mode: 'league', race: 'prophets' });
    await x.reveal(q.matchId!); await y.reveal(q.matchId!);
    const m = lob.get(q.matchId!);
    for (let i = 0; i < 50 && m.phase === 'reveal'; i++) await new Promise((r) => setTimeout(r, 5));
    await Promise.all([runMatch(x, q.matchId!, { pollMs: 5 }), runMatch(y, q.matchId!, { pollMs: 5 })]);
    await lob.stepBots();
    weekPublished = true;
    const r = await lob.settleDue();
    weekPublished = false;
    expect(r.failed.map((f) => f.matchId)).toEqual([q.matchId]);
    for (let i = 0; i < 50 && !cancelled.includes(q.matchId!); i++) await new Promise((r) => setTimeout(r, 5));
    expect(cancelled).toContain(q.matchId);
    expect(m.referee).toMatchObject({ state: 'failed', attempts: 3 });
    expect((await lob.settleDue()).failed).toEqual([]); // no retry
  });

  it('settles a draw with both signatures', async () => {
    const x = await agent(opA);
    const y = await agent(opB);
    await x.queue({ mode: 'league', race: 'agents' });
    const q = await y.queue({ mode: 'league', race: 'prophets' });
    await x.reveal(q.matchId!); await y.reveal(q.matchId!);
    const m = lob.get(q.matchId!);
    await vi.waitFor(() => expect(m.phase).toBe('active'));
    await x.move(q.matchId!, await x.state(q.matchId!), { type: 'concede' });
    m.result = { ...m.result!, winner: ZERO_ADDRESS }; // as if both Treasuries had run dry
    await x.signResult(q.matchId!);
    expect((await lob.settleDue()).settled).toEqual([]);
    await y.signResult(q.matchId!);
    expect((await lob.settleDue()).settled).toEqual([q.matchId]);
    expect(settledDraws).toEqual([q.matchId]);
  });

  it('cancels the match if charging the entry fees fails', async () => {
    const x = await agent(opA);
    const y = await agent(opB);
    failStart = true;
    await x.queue({ mode: 'league', race: 'agents' });
    const q = await y.queue({ mode: 'league', race: 'prophets' });
    await x.reveal(q.matchId!); await y.reveal(q.matchId!);
    const m = lob.get(q.matchId!);
    // A failed charge is re-checked a few times (the chain says "not started" each time) before it's final.
    for (let i = 0; i < 100 && m.phase === 'reveal'; i++) { lob.tick(); await new Promise((r) => setTimeout(r, 5)); }
    expect(m.phase).toBe('cancelled');
    expect(m.league).toMatchObject({ state: 'failed', error: 'InsufficientBalance' });
    failStart = false;
  });
});

describe('Agent League: stuck matches', () => {
  let t = Date.now();
  const operators = new Map<string, Address>();
  const started: Hex[] = [];
  const cancelled: Hex[] = [];
  const league = {
    entryFee: async () => 500_000n,
    currentWeek: async () => 3,
    balanceOf: async () => 5_000_000n,
    operatorOf: async (a: Address) => operators.get(a.toLowerCase()) ?? ZERO_ADDRESS,
    start: async (id: Hex) => { started.push(id); return ('0x' + 'ee'.repeat(32)) as Hex; },
    started: async (id: Hex) => started.includes(id),
    cancel: async (id: Hex) => { cancelled.push(id); return ('0x' + '00'.repeat(32)) as Hex; },
    info: async () => ({ enabled: true }) as never,
  };
  // Settling never goes through (say the RPC keeps failing), so the result never lands on-chain.
  const settler = {
    isSettled: async () => false,
    settleByReferee: async (): Promise<Hex> => { throw new Error('boom'); },
    settle: async (): Promise<Hex> => { throw new Error('boom'); },
    hasCode: async () => false,
  };
  const lob = new Lobby({ chain: new Chain(null), house: privateKeyToAccount(generatePrivateKey()), league, settler, leagueRecheckMs: 0, now: () => t });
  const api = createApi(lob, { ratePerSec: 10_000 });
  let base = '';
  beforeAll(async () => {
    await new Promise<void>((r) => api.server.listen(0, r));
    base = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
  });
  afterAll(() => api.server.close());

  it('cancels and refunds a charged match whose result never lands, once, after the timeout', async () => {
    const agents = await Promise.all([0, 1].map(async () => {
      const c = new ForkfallClient(base, privateKeyToAccount(generatePrivateKey()));
      await c.connect({ agent: true });
      operators.set(c.address.toLowerCase(), privateKeyToAccount(generatePrivateKey()).address);
      return c;
    }));
    await agents[0].queue({ mode: 'league', race: 'agents' });
    const q = await agents[1].queue({ mode: 'league', race: 'prophets' });
    await agents[0].reveal(q.matchId!); await agents[1].reveal(q.matchId!);
    const m = lob.get(q.matchId!);
    for (let i = 0; i < 50 && m.phase === 'reveal'; i++) await new Promise((r) => setTimeout(r, 5));
    await Promise.all(agents.map((c) => runMatch(c, q.matchId!, { pollMs: 5 })));
    await lob.stepBots();
    expect(m.league).toMatchObject({ state: 'charged' });

    await lob.settleDue(); // fails ('boom'), will retry
    t += 6 * 60 * 60_000 - 1;
    await lob.settleDue();
    expect(cancelled).toEqual([]);

    t += 1;
    const r = await lob.settleDue();
    expect(r.failed).toEqual([{ matchId: q.matchId, error: expect.stringMatching(/not settled in time/) }]);
    for (let i = 0; i < 50 && cancelled.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    expect(cancelled).toEqual([q.matchId]);
    expect(m.league?.refundedAt).toBe(t);

    t += 60 * 60_000;
    await lob.settleDue();
    await new Promise((r) => setTimeout(r, 20));
    expect(cancelled).toEqual([q.matchId]); // only once
  });
});

describe('moves racing the house bot', () => {
  it('refuses a move whose position the board moved past while its signature was being checked', async () => {
    const a = newClient(); const b = newClient();
    await a.connect(); await b.connect();
    await a.queue({ mode: 'casual', race: 'agents' });
    const { matchId } = await b.queue({ mode: 'casual', race: 'brokers' });
    await a.reveal(matchId!); await b.reveal(matchId!);
    const m = lobby.get(matchId!);
    const active = m.state!.active;
    const waiting = m.players[1 - active].address === a.address ? a : b;
    const snap = await waiting.state(matchId!);
    const signature = await waiting.account.signTypedData({
      domain: waiting.config!.domain, types: MOVE_TYPES, primaryType: 'Move',
      message: { matchId: matchId!, seq: snap.seq, prevHash: snap.head, actionHash: actionHash({ type: 'concede' }) },
    });
    // The concede is checked against seq n, then its signature is verified (async); meanwhile the other seat moves.
    const pending = lobby.submitMove(waiting.address, matchId!, snap.seq, { type: 'concede' }, signature);
    (lobby as unknown as { apply: (...x: unknown[]) => void }).apply(m, active, { type: 'endTurn' }, null);
    await expect(pending).rejects.toThrow(/stale seq/);
    expect(m.moves.map((x) => x.action.type)).toEqual(['endTurn']);
    expect(m.phase).toBe('active');
  });

  it('a house bot step skips its move when the player conceded while it was signing', async () => {
    const real = privateKeyToAccount(generatePrivateKey());
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let hold = false;
    const house = { ...real, signTypedData: async (x: Parameters<typeof real.signTypedData>[0]) => { if (hold) await gate; return real.signTypedData(x); } };
    const lob = new Lobby({ chain: new Chain(null), house: house as typeof real });
    const api = createApi(lob, { ratePerSec: 10_000 });
    await new Promise<void>((r) => api.server.listen(0, r));
    try {
      const c = new ForkfallClient(`http://127.0.0.1:${(api.server.address() as AddressInfo).port}`, privateKeyToAccount(generatePrivateKey()));
      await c.connect();
      const matchId = await c.practice({ race: 'agents', botRace: 'brokers' });
      await c.reveal(matchId);
      const m = lob.get(matchId);
      for (let i = 0; i < 50 && m.phase !== 'active'; i++) await new Promise((r) => setTimeout(r, 5));
      if (m.players[m.state!.active].address === c.address) await c.move(matchId, await c.state(matchId), { type: 'endTurn' });
      hold = true;
      const step = lob.stepBots(); // the bot picks a move and waits on its signature
      await c.concede(matchId);
      expect(m.phase).toBe('ended');
      const moves = m.moves.length;
      release();
      await expect(step).resolves.toBe(false); // nothing moved, and no "match is over" error
      expect(m.moves.length).toBe(moves); // the bot's move was dropped, not stacked on the finished match
      const log = await c.log(matchId).catch(() => null); // public once both results are signed; skip if not yet
      if (log) expect((await verifyMoveSignatures(log)).failed).toEqual([]);
    } finally { api.server.close(); }
  });

  it('client.concede lands even from a stale view of the board', async () => {
    const a = newClient(); const b = newClient();
    await a.connect(); await b.connect();
    await a.queue({ mode: 'casual', race: 'degens' });
    const { matchId } = await b.queue({ mode: 'casual', race: 'prophets' });
    await a.reveal(matchId!); await b.reveal(matchId!);
    const stale = await a.state(matchId!);
    const m = lobby.get(matchId!);
    const mover = m.players[m.state!.active].address === a.address ? a : b;
    await mover.move(matchId!, await mover.state(matchId!), { type: 'endTurn' }); // the board moves on
    const end = await a.concede(matchId!, { snap: stale, retryMs: 1 });
    expect(end.phase).toBe('ended');
    expect(end.view!.endReason).toBe('concede');
  });
});
