/**
 * PRD §12.5 / §8.2 — API: shapes, pagination, validation, error envelope,
 * rate limiting, search.
 */
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Server } from 'node:http';

// Env before config-dependent modules (ESM hoists static imports).
process.env.DATABASE_FILE = `data/test-api-${process.pid}.sqlite`;
process.env.API_RATE_LIMIT = '1000';
process.env.LOG_LEVEL = 'error';

// Fake BLEEP node for faucet pass-through tests — must be listening before
// config loads so BLEEP_RPC_URL resolves to it (upstream mode becomes "live",
// exercising the exact code path used against the real node).
import { createServer } from 'node:http';

const faucetCalls: { method: string; url: string; forwardedFor?: string }[] = [];
let faucetReply: { status: number; body: unknown } = {
  status: 200,
  body: {
    address: 'BLEEP1' + 'aa'.repeat(20),
    amount_bleep: 10,
    amount_micro: 1_000_000_000,
    cooldown_secs: 86_400,
    message: 'ok',
  },
};
const fakeNode = createServer((req, res) => {
  const url = req.url ?? '';
  if (req.method === 'POST' && url.startsWith('/faucet/')) {
    faucetCalls.push({
      method: 'POST',
      url,
      forwardedFor: typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'] : undefined,
    });
    res.writeHead(faucetReply.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(faucetReply.body));
    return;
  }
  if (req.method === 'GET' && url === '/faucet/status') {
    faucetCalls.push({ method: 'GET', url });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        balance_bleep: 99_990,
        balance_micro: 9_999_000_000_000,
        drip_amount_bleep: 10,
        cooldown_secs: 86_400,
        total_drips: 3,
      }),
    );
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});
await new Promise<void>((resolve) => fakeNode.listen(0, '127.0.0.1', () => resolve()));
const fakeAddr = fakeNode.address();
if (!fakeAddr || typeof fakeAddr === 'string') throw new Error('fake BLEEP node failed to bind');
process.env.BLEEP_RPC_URL = `http://127.0.0.1:${fakeAddr.port}`;

const { createDb } = await import('../src/db/index.js');
const { createApiApp } = await import('../src/api/server.js');
type Db = import('../src/db/index.js').Db;

let db: Db;
let server: Server;
let base: string;

before(async () => {
  db = createDb();
  const now = Date.now();

  await db.run(
    `INSERT INTO blocks (height, hash, previous_hash, tx_count, epoch, timestamp, proposer, merkle_root, consensus_mode, protocol_version, shard_id, indexed_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [100, 'a'.repeat(64), 'b'.repeat(64), 2, 0, 1_700_000_100, 'BLEEP1' + 'ab'.repeat(20), 'm', 'PoS', 6, 0, now],
  );
  await db.run(
    `INSERT INTO blocks (height, hash, previous_hash, tx_count, epoch, timestamp, proposer, merkle_root, consensus_mode, protocol_version, shard_id, indexed_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [101, 'c'.repeat(64), 'a'.repeat(64), 0, 0, 1_700_000_101, 'BLEEP1' + 'ab'.repeat(20), 'm', 'PoS', 6, 0, now],
  );
  await db.run(
    `INSERT INTO transactions (hash, block_height, chain_id, sender, receiver, amount, timestamp, nonce, tx_index, indexed_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ['d'.repeat(64), 100, 'BLEEP-PreTestnet-001', 'BLEEP1' + 'aa'.repeat(20), 'BLEEP1' + 'cc'.repeat(20), '5000000', 1_700_000_100, 1, 0, now],
  );
  await db.run(
    `INSERT INTO transactions (hash, block_height, chain_id, sender, receiver, amount, timestamp, nonce, tx_index, indexed_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ['e'.repeat(64), 100, 'BLEEP-PreTestnet-001', 'BLEEP1' + 'cc'.repeat(20), 'BLEEP1' + 'aa'.repeat(20), '250', 1_700_000_100, 7, 1, now],
  );
  await db.run(
    `INSERT INTO accounts (address, balance, nonce, first_seen_height, last_seen_height, tx_count, sent_count, received_count, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    ['BLEEP1' + 'aa'.repeat(20), '1000000', 2, 100, 100, 2, 1, 1, now],
  );
  await db.run(
    `INSERT INTO interchain_messages
       (intent_id, source_network, dest_network, direction, status, source_status, dest_status, sender, recipient, amount, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ['f'.repeat(64), 'bleep', 'ethereum', 'bleep->ethereum', 'completed', 'Settled', 'IntentFulfilled',
     'BLEEP1' + 'aa'.repeat(20), '0x' + '22'.repeat(20), '100000000', now - 60_000, now],
  );
  await db.run(
    `INSERT INTO validators (id, stake, status, reputation, joined_epoch, total_slashed, can_participate, updated_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    ['BLEEP1' + 'ab'.repeat(20), '5000000', 'Active', 99, 1, '0', 1, now],
  );

  const { app } = createApiApp(db);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (addr && typeof addr === 'object') base = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await new Promise<void>((resolve) => fakeNode.close(() => resolve()));
  await db.close();
  const f = process.env.DATABASE_FILE!;
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(f + suffix);
    } catch {
      /* ignore */
    }
  }
});

async function get(path: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, body: await res.json().catch(() => null) };
}

test('GET /api/blocks returns newest-first with keyset cursor', async () => {
  const { status, body } = await get('/api/blocks?limit=1');
  assert.equal(status, 200);
  assert.equal(body.blocks.length, 1);
  assert.equal(body.blocks[0].height, 101);
  assert.equal(body.latest_height, 101);
  assert.equal(body.next_cursor, '101');

  const page2 = await get('/api/blocks?limit=1&cursor=101');
  assert.equal(page2.body.blocks[0].height, 100);
  assert.equal(page2.body.next_cursor, '100'); // full page → cursor present

  const page3 = await get('/api/blocks?limit=1&cursor=100');
  assert.equal(page3.body.blocks.length, 0);
  assert.equal(page3.body.next_cursor, null);
});

test('GET /api/blocks/:height returns block + transactions + receipts', async () => {
  const { status, body } = await get('/api/blocks/100');
  assert.equal(status, 200);
  assert.equal(body.block.height, 100);
  assert.equal(body.transactions.length, 2);
  assert.equal(body.transactions[0].tx_index, 0);

  const missing = await get('/api/blocks/99999');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'not_found');
});

test('block height validation rejects garbage', async () => {
  const { status, body } = await get('/api/blocks/not-a-height');
  assert.equal(status, 400);
  assert.equal(body.error.code, 'bad_request');
});

test('GET /api/transactions + address filter + detail', async () => {
  const all = await get('/api/transactions?limit=10');
  assert.equal(all.status, 200);
  assert.equal(all.body.transactions.length, 2);

  const addr = 'BLEEP1' + 'aa'.repeat(20);
  const filtered = await get(`/api/transactions?address=${addr}`);
  assert.equal(filtered.body.transactions.length, 2); // sender once + receiver once

  const detail = await get(`/api/transactions/${'d'.repeat(64)}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.transaction.block_height, 100);

  const badHash = await get('/api/transactions/zzz');
  assert.equal(badHash.status, 400);

  const unknown = await get(`/api/transactions/${'0'.repeat(64)}`);
  assert.equal(unknown.status, 404);
});

test('GET /api/accounts/:address + history', async () => {
  const addr = 'BLEEP1' + 'aa'.repeat(20);
  const acct = await get(`/api/accounts/${addr}`);
  assert.equal(acct.status, 200);
  assert.equal(acct.body.account.address, addr);
  assert.equal(acct.body.account.tx_count, 2);

  const history = await get(`/api/accounts/${addr}/transactions`);
  assert.equal(history.status, 200);
  assert.equal(history.body.transactions.length, 2);

  const bad = await get('/api/accounts/nope');
  assert.equal(bad.status, 400);
});

test('GET /api/interchain listing + detail + status filter', async () => {
  const list = await get('/api/interchain?limit=10');
  assert.equal(list.status, 200);
  assert.equal(list.body.messages.length, 1);

  const detail = await get(`/api/interchain/${'f'.repeat(64)}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.message.status, 'completed');
  assert.deepEqual(detail.body.events, []);

  const filtered = await get('/api/interchain?status=failed');
  assert.equal(filtered.body.messages.length, 0);

  const badFilter = await get('/api/interchain?status=bogus');
  assert.equal(badFilter.status, 400);

  const badId = await get('/api/interchain/xyz');
  assert.equal(badId.status, 400);
});

test('GET /api/validators, /api/tokens, /api/network, /api/stats, /api/health', async () => {
  const v = await get('/api/validators');
  assert.equal(v.status, 200);
  assert.equal(v.body.count, 1);

  const t = await get('/api/tokens');
  assert.equal(t.body.tokens[0].symbol, 'BLEEP');
  assert.equal(t.body.tokens[0].max_supply, '20000000000000000');

  const n = await get('/api/network');
  assert.equal(n.body.chain_id, 'BLEEP-PreTestnet-001');

  const s = await get('/api/stats');
  assert.equal(s.body.latest_height, 101);
  assert.equal(s.body.total_transactions, 2);

  const h = await get('/api/health');
  assert.equal(h.status, 200);
  assert.equal(h.body.db, 'sqlite');
});

test('GET /api/search classifies hashes, heights, addresses, intent ids', async () => {
  const byHeight = await get('/api/search?q=100');
  assert.equal(byHeight.body.type, 'block');
  assert.equal(byHeight.body.found, true);

  const byTx = await get(`/api/search?q=${'d'.repeat(64)}`);
  assert.equal(byTx.body.type, 'transaction');

  const byIntent = await get(`/api/search?q=${'f'.repeat(64)}`);
  assert.equal(byIntent.body.type, 'interchain');

  const byAddr = await get(`/api/search?q=${'BLEEP1' + 'aa'.repeat(20)}`);
  assert.equal(byAddr.body.type, 'address');

  const notFound = await get(`/api/search?q=${'9'.repeat(64)}`);
  assert.equal(notFound.body.found, false);

  const empty = await get('/api/search');
  assert.equal(empty.status, 400);
});

test('unknown routes use the error envelope; docs are served', async () => {
  const nope = await get('/api/nope');
  assert.equal(nope.status, 404);
  assert.deepEqual(Object.keys(nope.body), ['error']);

  const docs = await fetch(`${base}/api/docs`);
  assert.equal(docs.status, 200);

  const spec = await get('/api/openapi.json');
  assert.equal(spec.body.openapi, '3.1.0');
  assert.ok(spec.body.paths['/interchain/{id}']);
});

test('rate limiter issues 429 with Retry-After once the bucket is empty', async () => {
  // Unit-test the middleware directly with a tiny bucket (HTTP-level testing
  // would need hundreds of requests at the process-wide limit of 1000/min).
  const { rateLimit } = await import('../src/api/ratelimit.js');
  const limiter = rateLimit(3);
  const makeRes = () => ({
    code: 0,
    headers: {} as Record<string, string>,
    setHeader(k: string, v: string) {
      this.headers[k] = v;
    },
    status(c: number) {
      this.code = c;
      return this;
    },
    json(_body: unknown) {
      return this;
    },
  });
  const req = { ip: '203.0.113.7', socket: { remoteAddress: '203.0.113.7' } } as any;
  const results: number[] = [];
  for (let i = 0; i < 4; i++) {
    const res = makeRes();
    let allowed = false;
    limiter(req as any, res as any, () => {
      allowed = true;
    });
    results.push(allowed ? 200 : res.code);
  }
  assert.deepEqual(results, [200, 200, 200, 429], 'fourth request at limit=3 must be rejected');
});

// ── Faucet pass-through (PRD §9 testnet tooling) ─────────────────────────────
test('GET /api/faucet/status passes the node FaucetStatusResp through', async () => {
  const res = await fetch(`${base}/api/faucet/status`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, number>;
  assert.equal(body.drip_amount_bleep, 10);
  assert.equal(body.total_drips, 3);
  assert.equal(body.cooldown_secs, 86_400);
  assert.equal(faucetCalls[faucetCalls.length - 1]?.url, '/faucet/status');
});

test('POST /api/faucet/{address} forwards to the node with client IP and passes 200 through', async () => {
  const addr = 'BLEEP1' + 'aa'.repeat(20);
  faucetReply = {
    status: 200,
    body: {
      address: addr,
      amount_bleep: 10,
      amount_micro: 1_000_000_000,
      cooldown_secs: 86_400,
      message: `10 test BLEEP sent to ${addr}. Valid on bleep-testnet-1.`,
    },
  };
  const before = faucetCalls.length;
  const res = await fetch(`${base}/api/faucet/${addr}`, { method: 'POST' });
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.amount_bleep, 10);
  assert.equal(body.address, addr);
  assert.ok(faucetCalls.length > before, 'node must be called');
  const call = faucetCalls[faucetCalls.length - 1]!;
  assert.equal(call.method, 'POST');
  assert.ok(call.url.endsWith(addr), `node saw path ${call.url}`);
  assert.ok(call.forwardedFor && call.forwardedFor.length > 0, 'client IP forwarded via x-forwarded-for');
});

test('POST /api/faucet rejects malformed addresses before touching the node', async () => {
  const before = faucetCalls.length;
  const res = await fetch(`${base}/api/faucet/0xdeadbeef`, { method: 'POST' });
  assert.equal(res.status, 400);
  const body = (await res.json()) as { error: { code: string; message: string } };
  assert.equal(body.error.code, 'bad_request');
  assert.match(body.error.message, /BLEEP1/);
  assert.equal(faucetCalls.length, before, 'node must not be called for invalid input');
});

test('POST /api/faucet passes node rate limits through (429 + envelope message)', async () => {
  faucetReply = {
    status: 429,
    body: { error: 'Address BLEEP1cccc… already dripped. Wait 86123 s (23 h 55 m).' },
  };
  const res = await fetch(`${base}/api/faucet/${'BLEEP1' + 'cc'.repeat(20)}`, { method: 'POST' });
  assert.equal(res.status, 429);
  const body = (await res.json()) as { error: { code: string; message: string } };
  assert.equal(body.error.code, 'faucet_rejected');
  assert.match(body.error.message, /already dripped/);
  assert.match(body.error.message, /Wait 86123 s/);
});
