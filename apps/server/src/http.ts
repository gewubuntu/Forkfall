import { CARDS, type Action } from '@forkfall/engine';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib';
import { extname, join, normalize } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { getAddress, isAddress, verifyMessage, type Address, type Hex } from 'viem';
import { ApiError, isAddressText, type Lobby } from './lobby.ts';
import { verifySessionLogin } from './auth.ts';
import { EXPLORER, forLog, isChainError, publicError, type AddressBook } from './chain.ts';
import { remember } from './remember.ts';
import type { HumanVerification } from './humans.ts';
import type { Rewards } from './rewards.ts';
import type { Profiles } from './profiles.ts';
import type { Quests } from './quests.ts';
import type { Invites } from './invites.ts';
import type { Sealed } from './sealed.ts';
import type { Metrics } from './metrics.ts';
import { Live } from './live.ts';
import { serveMetadata } from './metadata.ts';
import type { StateStore } from './state.ts';
import type { LeaguePayouts } from './league.ts';
import type { Delegation } from '@forkfall/sdk';

interface Session {
  address: Address;
  agent: boolean;
  bucket: number;
  refilledAt: number;
  /** Wallet login: the in-browser key authorized to sign moves, and the SIWE delegation proving it. */
  sessionKey?: Address;
  delegation?: Delegation;
  expiresAt?: number;
  createdAt?: number;
}

const NONCE_TTL_MS = 5 * 60 * 1000;
/** Sessions without an expiry (signature login, used by agents) are forgotten at a restart after this long. */
const SIGNATURE_SESSION_KEEP_MS = 30 * 24 * 3600_000;
/** Sessions are stored under a hash of their token: the file never holds a usable bearer token. */
const tokenKey = (token: string) => createHash('sha256').update(token).digest('hex');

interface SavedSessions {
  v: 1;
  sessions: [string, Omit<Session, 'bucket' | 'refilledAt'>][];
}

/** Same rate limit for every player, human or agent. */
const RATE_PER_SEC = 10;
const BURST = 30;

export function createApi(lobby: Lobby, opts: { staticDir?: string; ratePerSec?: number; humans?: HumanVerification; rewards?: Rewards; publicUrl?: string; payouts?: LeaguePayouts; profiles?: Profiles; quests?: Quests; invites?: Invites; sealed?: Sealed; metrics?: Metrics; store?: StateStore | null } = {}) {
  const ratePerSec = opts.ratePerSec ?? RATE_PER_SEC;
  const burst = Math.max(BURST, ratePerSec * 3);
  /** token hash → session. Persisted (when a store is given) so a restart doesn't sign everyone out. */
  const sessions = new Map<string, Session>();
  const store = opts.store ?? null;
  {
    const saved = store?.read<SavedSessions>('sessions.json');
    const now = Date.now();
    for (const [k, v] of saved?.v === 1 ? saved.sessions : []) {
      if (v.expiresAt ? v.expiresAt < now : (v.createdAt ?? 0) < now - SIGNATURE_SESSION_KEEP_MS) continue;
      sessions.set(k, { ...v, bucket: burst, refilledAt: now });
    }
  }
  const pruneSessions = () => {
    const now = Date.now();
    for (const [k, v] of sessions) {
      if (v.expiresAt ? v.expiresAt < now : (v.createdAt ?? now) < now - SIGNATURE_SESSION_KEEP_MS) sessions.delete(k);
    }
  };
  setInterval(pruneSessions, 3600_000).unref();
  const saveSessions = () => {
    pruneSessions();
    if (!store) return;
    try {
      store.write('sessions.json', {
        v: 1,
        sessions: [...sessions].map(([k, { bucket: _b, refilledAt: _r, ...rest }]) => [k, rest]),
      } satisfies SavedSessions);
    } catch (e) { console.error('could not save sessions', e); }
  };
  const addSession = (token: string, s: Omit<Session, 'bucket' | 'refilledAt' | 'createdAt'>) => {
    sessions.set(tokenKey(token), { ...s, bucket: burst, refilledAt: Date.now(), createdAt: Date.now() });
    saveSessions();
  };
  const dropSession = (token: string) => { if (sessions.delete(tokenKey(token))) saveSessions(); };
  /** Server-issued login nonces: who asked for it, and until when it works. Single use. Oldest first. */
  const issued = new Map<string, { address: Address; expiresAt: number }>();
  const spendNonce = (nonce: string) => {
    const n = issued.get(nonce);
    if (!n || n.expiresAt < Date.now()) return null;
    issued.delete(nonce);
    return n;
  };
  // Chain data that every open page keeps asking for. Payouts and rated matches read the chain itself.
  // Only a yes is worth keeping: a no ends when the player verifies, and null means the read failed.
  const eligible = remember((a) => opts.quests?.eligibleFor(a) ?? Promise.resolve(null), 60_000, { keep: (v) => v === true });
  const leagueInfo = remember(() => lobby.opts.league!.info(), 15_000);

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'content-type, authorization');
    res.setHeader('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    try {
      let url: URL;
      try { url = new URL(req.url ?? '/', 'http://x'); } catch { throw new ApiError(400, 'bad address'); } // "//" for one
      if (serveMetadata(req, res, url.pathname, opts.publicUrl)) return;
      if (!url.pathname.startsWith('/v1/')) return serveStatic(req, url.pathname, res, opts.staticDir);
      if (opts.metrics && url.pathname === '/v1/metrics' && url.searchParams.get('format') === 'csv') {
        // Built before the headers go out: a failure here must still answer with the JSON 500 below.
        const csv = opts.metrics.csv(Number(url.searchParams.get('days') ?? 30));
        res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8' });
        res.end(csv);
        return;
      }
      const session = authSession(req);
      if (session) rateLimit(session, Date.now());
      const body = req.method === 'POST' ? await readJson(req) : {};
      const out = await route(req.method ?? 'GET', url, body, session, req);
      send(res, 200, out);
    } catch (e) {
      if (e instanceof ApiError) { send(res, e.status, { error: e.message }); return; }
      console.error(`${req.method} ${req.url} failed:`, forLog(e));
      if (isChainError(e)) send(res, 503, { error: 'The game server can’t reach the blockchain right now. Try again in a minute.' });
      else send(res, 500, { error: 'Something went wrong on the game server.' });
    }
  };

  /** Sign-in with an invite (`ref`): counted only for a wallet that has never played (Invites checks). */
  function invited(address: string, ref: unknown) {
    if (opts.invites && typeof ref === 'string' && isAddress(ref)) opts.invites.invite(address, ref, 'link');
  }

  /** A challenge view with the pack gift held for it, if any. */
  function withGift<T extends { code: string }>(view: T, viewer: string | null): T {
    const gift = opts.invites?.giftView(view.code, viewer);
    return gift ? { ...view, gift } : view;
  }

  function authSession(req: IncomingMessage): Session | null {
    const h = req.headers.authorization;
    return h?.startsWith('Bearer ') ? sessionFor(h.slice(7)) : null;
  }

  function sessionFor(token: string): Session | null {
    const s = sessions.get(tokenKey(token));
    if (s?.expiresAt && s.expiresAt < Date.now()) { dropSession(token); return null; }
    return s ?? null;
  }

  function need(s: Session | null): Session {
    if (!s) throw new ApiError(401, 'authenticate first (GET /v1/auth/nonce, POST /v1/auth)');
    return s;
  }

  function needSealed(): Sealed {
    if (!opts.sealed) throw new ApiError(503, 'Sealed is not enabled on this server');
    return opts.sealed;
  }

  function rateLimit(s: Session, now: number) {
    s.bucket = Math.min(burst, s.bucket + ((now - s.refilledAt) / 1000) * ratePerSec);
    s.refilledAt = now;
    if (s.bucket < 1) throw new ApiError(429, 'rate limited');
    s.bucket -= 1;
  }

  async function route(method: string, url: URL, body: any, session: Session | null, req: IncomingMessage): Promise<unknown> {
    const p = url.pathname.split('/').filter(Boolean).slice(1); // drop "v1"
    const key = `${method} /${p.map((x, i) => (i === 1 && p[0] === 'matches' ? ':id' : i === 1 && p[0] === 'challenges' ? ':code' : x)).join('/')}`;
    const matchId = p[1] as Hex;
    switch (key) {
      case 'GET /config':
        return {
          chainId: lobby.opts.chain.chainId,
          settlement: lobby.opts.chain.settlement,
          onchain: lobby.opts.chain.online,
          domain: { ...lobby.domain, chainId: Number(lobby.domain.chainId) },
          season: await lobby.opts.chain.recentSeason(),
          turnSeconds: lobby.turnMs / 1000,
          bankSeconds: lobby.bankMs / 1000,
          house: lobby.opts.house.address,
          contracts: hubContracts(lobby.opts.chain.book),
          explorer: EXPLORER[lobby.opts.chain.chainId] ?? null,
        };
      case 'GET /cards': return CARDS;
      case 'GET /auth/nonce': {
        const a = url.searchParams.get('address') ?? '';
        if (!isAddress(a)) throw new ApiError(400, 'address required');
        const nonce = randomBytes(12).toString('hex');
        const now = Date.now();
        for (const [n, { expiresAt }] of issued) { if (expiresAt >= now) break; issued.delete(n); }
        issued.set(nonce, { address: getAddress(a), expiresAt: now + NONCE_TTL_MS });
        return { message: loginMessage(getAddress(a), nonce), nonce };
      }
      case 'POST /auth': {
        if (!isAddressText(body.address) || !isAddress(body.address)) throw new ApiError(400, 'address required');
        const address = getAddress(body.address);
        // Every nonce stands on its own: someone else asking for one with this address doesn't cancel it.
        const nonce = /\nnonce: ([0-9a-f]{24})$/.exec(text(body.message))?.[1] ?? '';
        const message = loginMessage(address, nonce);
        if (issued.get(nonce)?.address !== address || message !== body.message) throw new ApiError(400, 'unknown or stale nonce');
        const ok = await verifyMessage({ address, message, signature: body.signature }).catch(() => false);
        if (!ok) throw new ApiError(401, 'bad signature');
        if (!spendNonce(nonce)) throw new ApiError(400, 'unknown or stale nonce'); // used or expired while we checked
        const token = randomBytes(24).toString('hex');
        addSession(token, { address, agent: !!body.agent });
        invited(address, body.ref);
        return { token, address };
      }
      case 'POST /auth/session': {
        // Wallet sign-in: SIWE delegation to a session key + the key's proof over a fresh nonce.
        const nonce = text(body.nonce);
        if (!spendNonce(nonce)) throw new ApiError(400, 'unknown or expired nonce');
        const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
        const v = await verifySessionLogin({ delegation: body.delegation, nonce, proof: body.proof, chain: lobby.opts.chain, origin });
        const token = randomBytes(24).toString('hex');
        addSession(token, { address: v.wallet, agent: false, sessionKey: v.sessionKey, delegation: v.delegation, expiresAt: v.expiresAt });
        invited(v.wallet, body.ref);
        return { token, address: v.wallet, sessionKey: v.sessionKey, expiresAt: v.expiresAt };
      }
      case 'GET /auth/me': {
        const s = need(session);
        const chain = lobby.opts.chain;
        const [agent, human, banned, agentId] = await Promise.all([
          chain.isAgent(s.address).catch(() => false),
          chain.isHuman(s.address).catch(() => false),
          chain.isBanned(s.address).catch(() => false),
          chain.agentOf(s.address).catch(() => 0),
        ]);
        return {
          address: s.address, sessionKey: s.sessionKey ?? null, expiresAt: s.expiresAt ?? null,
          agent: s.agent || agent, agentId, verifiedHuman: human, bannedFromRanked: banned, onchain: chain.online,
        };
      }
      case 'POST /auth/logout': {
        const h = req.headers.authorization;
        if (h?.startsWith('Bearer ')) { dropSession(h.slice(7)); live.revoke(h.slice(7)); }
        return { ok: true };
      }
      case 'POST /queue': { const s = need(session); return lobby.enqueue(s.address, body, s.agent); }
      case 'GET /queue': return lobby.queueStatus(need(session).address);
      case 'DELETE /queue': lobby.leaveQueue(need(session).address); return { ok: true };
      case 'POST /practice': { const s = need(session); return lobby.practice(s.address, body, s.agent); }
      case 'GET /human': {
        if (!opts.humans) throw new ApiError(404, 'human verification is not enabled on this server');
        return opts.humans.status(need(session).address);
      }
      case 'POST /human/verify': {
        if (!opts.humans) throw new ApiError(404, 'human verification is not enabled on this server');
        return opts.humans.verify(need(session).address, text(body.method), body);
      }
      case 'GET /league': {
        // Agent League: week, entry fee, split, current pot and standings (and your balance with ?address=).
        const league = lobby.opts.league;
        if (!league) return { enabled: false };
        const a = url.searchParams.get('address');
        if (a && !isAddress(a)) throw new ApiError(400, 'address must be an address');
        const info = await leagueInfo('');
        return a ? { ...info, balance: (await league.balanceOf(getAddress(a))).toString() } : info;
      }
      case 'GET /league/claims': {
        const list = (url.searchParams.get('agents') ?? '').split(',').filter(Boolean);
        if (!list.length || !list.every((x) => isAddress(x))) throw new ApiError(400, 'agents=<address,…> required');
        return { claims: opts.payouts?.claims(list.map((x) => getAddress(x))) ?? [] };
      }
      case 'GET /profile': {
        const a = url.searchParams.get('address') as Address | null;
        if (!a || !/^0x[0-9a-fA-F]{40}$/.test(a)) throw new ApiError(400, 'address required');
        if (!opts.profiles) return { profile: { title: null, cardBack: null, badge: null, tutorial: false, lessons: [] }, unlocked: [] };
        return { profile: opts.profiles.get(a), unlocked: await opts.profiles.unlocked(a, 'recent') };
      }
      case 'POST /profile/tutorial': {
        if (!opts.profiles) throw new ApiError(503, 'profiles are not enabled on this server');
        const who = need(session).address;
        const lesson = body?.lesson === undefined ? 'basics' : body.lesson;
        if (typeof lesson !== 'string') throw new ApiError(400, 'lesson must be a string');
        try { return { profile: opts.profiles.completeLesson(who, lesson) }; } catch (e) { throw refused(e); }
      }
      // ─── Friend challenges (casual) ───
      case 'POST /challenges': {
        const who = need(session);
        return lobby.createChallenge(who.address, body, who.agent);
      }
      case 'GET /challenges': {
        const who = need(session).address;
        const { outgoing, incoming } = lobby.challengesFor(who);
        return { outgoing: outgoing.map((c) => withGift(c, who)), incoming: incoming.map((c) => withGift(c, who)) };
      }
      case 'GET /challenges/:code': return withGift(lobby.challengeView(lobby.challenge(p[1]), session?.address ?? null), session?.address ?? null);
      case 'POST /challenges/:code/accept': {
        const who = need(session);
        // A wallet that has never played, accepting a challenge, was invited by the challenger. Newness is checked
        // before the accept (the match it creates would make them a known player), recorded only once it succeeds.
        const c = lobby.challenge(p[1]);
        const wasNew = !!opts.invites && c.state === 'open' && (!c.to || c.to.toLowerCase() === who.address.toLowerCase())
          && !lobby.hasPlayed(who.address);
        const out = await lobby.acceptChallenge(who.address, p[1], body, who.agent);
        if (wasNew) opts.invites!.invite(who.address, c.from.address, 'challenge', true);
        return out;
      }
      case 'POST /challenges/:code/gift': {
        if (!opts.invites?.offersGifts) throw new ApiError(503, 'pack gifts are not enabled on this server');
        const who = need(session).address;
        const c = lobby.challenge(p[1]);
        if (c.from.address.toLowerCase() !== who.toLowerCase()) throw new ApiError(403, 'only the challenger can attach a gift');
        if (!opts.invites.giftView(c.code, who) && c.state !== 'open') throw new ApiError(409, `this challenge was already ${c.state}`);
        return opts.invites.attachGift(c.code, who);
      }
      case 'GET /invites': {
        if (!opts.invites) throw new ApiError(503, 'referrals are not enabled on this server');
        return opts.invites.status(need(session).address);
      }
      case 'GET /metrics': {
        if (!opts.metrics) throw new ApiError(503, 'metrics are not enabled on this server');
        return opts.metrics.cachedReport(Number(url.searchParams.get('days') ?? 30));
      }
      case 'GET /sealed': return needSealed().status(need(session).address);
      case 'POST /sealed/start': return needSealed().start(need(session).address, body?.share, body?.commit);
      case 'POST /sealed/deck': return needSealed().setDeck(need(session).address, body?.deck);
      case 'POST /sealed/queue': { const s = need(session); return needSealed().enqueue(s.address, body?.seedCommit, s.agent); }
      case 'DELETE /sealed/queue': return needSealed().leave(need(session).address);
      case 'POST /sealed/abandon': return needSealed().abandon(need(session).address);
      case 'DELETE /challenges/:code': return lobby.closeChallenge(need(session).address, p[1]);
      case 'GET /quests': {
        if (!opts.quests) throw new ApiError(503, 'quests are not enabled on this server');
        const a = url.searchParams.get('address') ?? session?.address;
        if (!a || !/^0x[0-9a-fA-F]{40}$/.test(a)) throw new ApiError(400, 'address required');
        // As with the pass below: only a player's own quests ask the chain whether they can be paid.
        if (session?.address.toLowerCase() !== a.toLowerCase()) return opts.quests.status(a);
        const canBePaid = await eligible(a.toLowerCase());
        if (canBePaid) opts.quests.releaseHeld(a); // verified since: pay what was held without waiting for the re-check
        return { ...opts.quests.status(a), eligible: canBePaid };
      }
      case 'GET /pass': {
        if (!opts.quests) throw new ApiError(503, 'the season pass is not enabled on this server');
        const a = url.searchParams.get('address') ?? session?.address;
        if (!a || !/^0x[0-9a-fA-F]{40}$/.test(a)) throw new ApiError(400, 'address required');
        // Chain reads (premium pass, eligibility) only for the signed-in player's own pass, which the rate limit covers;
        // anyone else sees the cached state.
        if (session?.address.toLowerCase() !== a.toLowerCase()) return opts.quests.passStatus(a);
        if (url.searchParams.get('sync') === '1') await opts.quests.syncPremium(a, true);
        const canBePaid = await eligible(a.toLowerCase());
        if (canBePaid) opts.quests.releaseHeld(a);
        return { ...opts.quests.passStatus(a), eligible: canBePaid };
      }
      case 'POST /quests/reroll': {
        if (!opts.quests) throw new ApiError(503, 'quests are not enabled on this server');
        const who = need(session).address;
        try { return opts.quests.reroll(who, Number(body?.slot)); } catch (e) { throw refused(e); }
      }
      case 'POST /profile/cosmetics': {
        if (!opts.profiles) throw new ApiError(503, 'profiles are not enabled on this server');
        const who = need(session).address;
        try { return { profile: await opts.profiles.equip(who, body) }; } catch (e) { throw refused(e); }
      }
      case 'GET /rewards': {
        const a = url.searchParams.get('address') ?? '';
        if (!isAddress(a)) throw new ApiError(400, 'address required');
        return { seasons: opts.rewards?.forPlayer(getAddress(a)) ?? [] };
      }
      case 'GET /matches': {
        const player = url.searchParams.get('player');
        if (player && !isAddress(player)) throw new ApiError(400, 'player must be an address');
        return { matches: lobby.list(player as Address | null) };
      }
      case 'GET /leaderboard': {
        const season = url.searchParams.get('season');
        return lobby.leaderboard(season === null ? undefined : Number(season));
      }
      case 'GET /matches/:id': return lobby.snapshot(lobby.get(matchId), session?.address ?? null);
      case 'GET /matches/:id/events':
        return lobby.eventsSince(lobby.get(matchId), session?.address ?? null, Number(url.searchParams.get('since') ?? 0));
      case 'POST /matches/:id/reveal': return lobby.reveal(need(session).address, matchId, body.seedShare, body.deckSalt);
      case 'POST /matches/:id/moves':
      {
        const s = need(session);
        const auth = s.sessionKey && s.delegation ? { sessionKey: s.sessionKey, delegation: s.delegation } : undefined;
        return lobby.submitMove(s.address, matchId, Number(body.seq), body.action as Action, body.signature, auth);
      }
      case 'GET /matches/:id/result': return lobby.resultFor(matchId);
      case 'POST /matches/:id/result': return lobby.submitResultSig(need(session).address, matchId, body.signature);
      case 'GET /matches/:id/settlement': return lobby.settlement(matchId);
      case 'GET /matches/:id/log': return lobby.log(matchId);
      default: throw new ApiError(404, `no route ${key}`);
    }
  }

  // The handler answers its own errors. If even that fails (the client is gone, half a response is out), only this
  // request may end: an unhandled rejection would take every running match down with it.
  const server = createServer((req, res) => { handler(req, res).catch((e) => { console.error('request failed', e); res.destroy(); }); });
  // Live notices (WebSocket on /v1/live): the lobby pushes "something changed" so clients don't poll.
  const live = new Live(server, { authenticate: (token) => sessionFor(token), trustProxy: process.env.TRUST_PROXY === '1' });
  lobby.bus = live;
  server.on('close', () => live.close());
  return { handler, server, live };
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 64 * 1024) throw new ApiError(413, 'body too large');
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new ApiError(400, 'invalid JSON'); }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError(400, 'the body must be a JSON object');
  return body;
}

const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
  '.webp': 'image/webp', '.avif': 'image/avif', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm',
  '.ico': 'image/x-icon', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json',
};
/** Text-like files worth compressing (images and fonts already are). */
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.svg', '.json', '.wasm', '.txt']);
/** Each file read and compressed once per build (keyed by mtime), not on every request. */
const staticCache = new Map<string, { mtime: number; raw: Buffer; br?: Buffer; gzip?: Buffer }>();

/** A string from a request body; anything else counts as empty (String() throws on {"toString": 1}). */
const text = (x: unknown) => (typeof x === 'string' ? x : '');
const loginMessage = (address: Address, nonce: string) => `Forkfall login\naddress: ${address}\nnonce: ${nonce}`;
/** A module said no to the request (its message is for the player), unless it was the chain that failed. */
const refused = (e: unknown) => (isChainError(e) ? e : new ApiError(400, publicError(e)));

/**
 * The web app (apps/web/dist). Hashed build output under /assets/ is cached for a year; everything else (index.html
 * and the SPA fallback) is revalidated. Text is sent brotli- or gzip-compressed when the client accepts it, so a phone
 * on 4G downloads a fraction of the bytes even without a compressing proxy in front.
 */
function serveStatic(req: IncomingMessage, path: string, res: ServerResponse, dir?: string) {
  if (!dir) throw new ApiError(404, 'not found');
  const rel = normalize(path).replace(/^(\.\.[/\\])+/, '');
  let file = join(dir, rel);
  if (!file.startsWith(dir) || !existsSync(file) || !statSync(file).isFile()) {
    // A missing build file (an old chunk after a deploy) must fail, not get the app page cached for a year.
    if (file.startsWith(join(dir, 'assets/'))) throw new ApiError(404, 'not found');
    // The landing page, a lesson, Fork Run and the puzzle get the lighter page without the wallet stack (apps/web/light.html), when built.
    const light = join(dir, 'light.html');
    file = /^\/((learn\/[^/]+|run|puzzle)\/?)?$/.test(path) && existsSync(light) ? light : join(dir, 'index.html');
  }
  const ext = extname(file);
  const mtime = statSync(file).mtimeMs;
  let entry = staticCache.get(file);
  if (!entry || entry.mtime !== mtime) staticCache.set(file, entry = { mtime, raw: readFileSync(file) });
  const headers: Record<string, string> = {
    'content-type': MIME[ext] ?? 'application/octet-stream',
    'cache-control': file.startsWith(join(dir, 'assets/')) ? 'public, max-age=31536000, immutable' : 'no-cache',
  };
  let body = entry.raw;
  if (COMPRESSIBLE.has(ext) && body.length > 1024) {
    headers.vary = 'accept-encoding';
    const accept = String(req.headers['accept-encoding'] ?? '');
    if (/\bbr\b/.test(accept)) {
      body = entry.br ??= brotliCompressSync(entry.raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 9 } });
      headers['content-encoding'] = 'br';
    } else if (/\bgzip\b/.test(accept)) {
      body = entry.gzip ??= gzipSync(entry.raw, { level: 9 });
      headers['content-encoding'] = 'gzip';
    }
  }
  headers['content-length'] = String(body.length);
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

const CONTRACT_KEYS = [
  'CardRegistry', 'StarterDecks', 'PackSale', 'Crafting', 'DeckRegistry', 'MatchSettlement',
  'AgentRegistry', 'HumanRegistry', 'SeasonRewards', 'AgentLeague', 'QuestRewards', 'SeasonPass', 'PackGifts', 'TestUSDC', 'TestFALL',
] as const;

function hubContracts(book: AddressBook | null) {
  if (!book) return null;
  return Object.fromEntries(CONTRACT_KEYS.map((k) => [k, book[k]]));
}
