import { afterAll, beforeAll, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pad, toHex } from 'viem';

// The real process (main.ts) against a fake node: its log is copied into issues and chats, so the RPC key stays out.

const SECRET = 'FAKEKEY123';
let quota = Infinity; // answers left on the plan
const node = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const { id, method } = JSON.parse(body) as { id: number; method: string };
    if (quota-- <= 0) { res.writeHead(400).end('Monthly capacity limit exceeded.'); return; }
    const result = method === 'eth_chainId' ? toHex(31337) : method === 'eth_getCode' ? '0x60' : method === 'eth_call' ? pad('0x1') : '0x1';
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
});
beforeAll(() => new Promise<void>((r) => { node.listen(0, '127.0.0.1', r); }));
afterAll(() => { node.close(); });

/** Start the referee and read its output until it listens or ends. */
function boot(): Promise<{ out: string; code: number | null }> {
  const dir = mkdtempSync(join(tmpdir(), 'forkfall-boot-'));
  const book = join(dir, 'book.json');
  const contracts = ['MatchSettlement', 'AgentRegistry', 'HumanRegistry', 'DeckRegistry'];
  writeFileSync(book, JSON.stringify({ chainId: 31337, ...Object.fromEntries(contracts.map((c, i) => [c, pad(toHex(i + 1), { size: 20 })])) }));
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  const p = spawn(process.execPath, ['--import', 'tsx', join(root, 'apps/server/src/main.ts')], {
    cwd: root, timeout: 15_000,
    env: {
      PATH: process.env.PATH, HOME: dir, CHAIN_ID: '31337', PORT: '0', DEPLOYMENTS_FILE: book, SETTLEMENT_DIR: dir, MATCH_ARCHIVE_DIR: dir, STATE_DIR: dir,
      PROFILES_FILE: join(dir, 'p.json'), QUESTS_FILE: join(dir, 'q.json'), METRICS_FILE: join(dir, 'm.json'), INVITES_FILE: join(dir, 'i.json'), SEALED_FILE: join(dir, 's.json'),
      RPC_URL: `http://127.0.0.1:${(node.address() as AddressInfo).port}/v2/${SECRET}`,
    },
  });
  return new Promise((resolve) => {
    let out = '';
    const read = (d: Buffer) => { out += d; if (out.includes('on-chain checks ON')) p.kill(); };
    p.stdout.on('data', read);
    p.stderr.on('data', read);
    p.on('close', (code) => resolve({ out, code }));
  });
}

it('says which RPC host it uses, without the key in its URL', async () => {
  quota = Infinity;
  const { out } = await boot();
  expect(out).toMatch(/on-chain checks ON via 127\.0\.0\.1:\d+/);
  expect(out).not.toContain(SECRET);
}, 20_000);

it('says why it can’t start when the RPC gives up halfway through the checks, without the key', async () => {
  quota = 2; // the chain id and the contract code, then nothing
  const { out, code } = await boot();
  expect(code).toBe(1);
  expect(out).toContain('Forkfall referee cannot start');
  expect(out).toContain('Monthly capacity limit exceeded');
  expect(out).not.toContain(SECRET);
}, 20_000);
