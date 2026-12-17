/**
 * PRD §12.3 — Sepolia indexing: event detection, receipt verification,
 * idempotent ingest, checkpoint resume.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Env before config-dependent modules (ESM hoists static imports).
process.env.DATABASE_FILE = `data/test-sepolia-${process.pid}.sqlite`;
process.env.LOG_LEVEL = 'error';

const { createDb } = await import('../src/db/index.js');
const { SepoliaIndexer } = await import('../src/indexer/sepolia.js');
const { loadCheckpoint } = await import('../src/indexer/state.js');
const { decodeIntentFulfilled, encodeIntentFulfilled, INTENT_FULFILLED_TOPIC } = await import('../src/clients/eth.js');
type Db = import('../src/db/index.js').Db;
type EthClient = import('../src/clients/eth.js').EthClient;
type Log = import('../src/clients/eth.js').Log;

// ── fake ethereum ─────────────────────────────────────────────────────────────

const CONTRACT = '0x' + '11'.repeat(20);
const intentId = 'ab'.repeat(32);
const recipient = '0x' + '22'.repeat(20);

const logs: Log[] = [];
let receiptStatus: '0x1' | '0x0' = '0x1';
let head = 20;

function makeEth(): EthClient {
  return {
    endpoint: 'fake://eth',
    chainId: async () => '0xaa36a7',
    blockNumber: async () => '0x' + head.toString(16),
    getLogs: async (filter: { fromBlock: string; toBlock: string }) => {
      const from = Number.parseInt(filter.fromBlock, 16);
      const to = Number.parseInt(filter.toBlock, 16);
      return logs.filter((l) => {
        const bn = Number.parseInt(l.blockNumber, 16);
        return bn >= from && bn <= to;
      });
    },
    getTransactionReceipt: async (hash: string) => {
      const log = logs.find((l) => l.transactionHash === hash);
      if (!log) return null;
      return {
        transactionHash: hash,
        blockNumber: log.blockNumber,
        blockHash: '0x' + '33'.repeat(32),
        status: receiptStatus,
        logs: [log],
      };
    },
    getBlockByNumber: async (n: string) => ({
      number: n,
      hash: '0x' + '44'.repeat(32),
      timestamp: '0x' + (1_700_000_000 + Number.parseInt(n, 16)).toString(16),
    }),
    rpc: async () => {
      throw new Error('not used');
    },
  } as unknown as EthClient;
}

function seedLog(blockNumber: number, txHash: string, status: '0x1' | '0x0' = '0x1'): void {
  const enc = encodeIntentFulfilled({
    intentId,
    recipient,
    amount: '250000000',
    deadline: 1_800_000_000,
    timestamp: 1_700_000_000 + blockNumber,
  });
  logs.push({
    address: CONTRACT,
    topics: enc.topics,
    data: enc.data,
    blockNumber: '0x' + blockNumber.toString(16),
    transactionHash: txHash,
    transactionIndex: '0x0',
    logIndex: '0x0',
  });
  receiptStatus = status;
}

// ── tests ─────────────────────────────────────────────────────────────────────

const db: Db = createDb();
const eth = makeEth();
const indexer = new SepoliaIndexer(db, eth);

after(async () => {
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

test('encode/decode IntentFulfilled round-trips (topic0 = keccak signature)', () => {
  const enc = encodeIntentFulfilled({ intentId, recipient, amount: '250000000', deadline: 1_800_000_000, timestamp: 1_700_000_005 });
  assert.equal(enc.topics[0], INTENT_FULFILLED_TOPIC);
  const fake: Log = {
    address: CONTRACT,
    topics: enc.topics,
    data: enc.data,
    blockNumber: '0xa',
    transactionHash: '0x' + '55'.repeat(32),
    transactionIndex: '0x0',
    logIndex: '0x0',
  };
  const decoded = decodeIntentFulfilled(fake);
  assert.ok(decoded);
  assert.equal(decoded.intentId, intentId);
  assert.equal(decoded.recipient, recipient);
  assert.equal(decoded.amount, '250000000');
  assert.equal(decoded.deadline, 1_800_000_000);
  assert.equal(decoded.timestamp, 1_700_000_005);
});

test('indexes events with verified receipt status and advances checkpoint', async () => {
  seedLog(10, '0x' + '66'.repeat(32), '0x1');
  seedLog(11, '0x' + '77'.repeat(32), '0x1');

  const rows = await indexer.tick();
  assert.ok(rows >= 2, `expected >=2 events, got ${rows}`);

  const events = await db.query<{ event_name: string; status: string; intent_id: string; block_number: number }>(
    'SELECT event_name, status, intent_id, block_number FROM contract_events ORDER BY block_number',
  );
  assert.equal(events.length, 2);
  assert.equal(events[0].event_name, 'IntentFulfilled');
  assert.equal(events[0].status, 'success');
  assert.equal(events[0].intent_id, intentId);

  const cp = await loadCheckpoint<{ lastScanned: number; started: boolean }>(db, 'sepolia-indexer', { lastScanned: -1, started: false });
  assert.ok(cp.lastScanned >= head - 6, `checkpoint should reach safe head, got ${cp.lastScanned}`);
});

test('idempotent: rescanning the same range does not duplicate events', async () => {
  const before = Number((await db.query<{ c: number }>('SELECT COUNT(*) as c FROM contract_events'))[0].c);
  // Rewind checkpoint to force a rescan of the seeded range.
  await db.run('UPDATE indexer_state SET checkpoint = ? WHERE name = ?', [
    JSON.stringify({ lastScanned: 5, started: true }),
    'sepolia-indexer',
  ]);
  await indexer.tick();
  const after = Number((await db.query<{ c: number }>('SELECT COUNT(*) as c FROM contract_events'))[0].c);
  assert.equal(after, before, 'unique (network, tx_hash, log_index) prevents duplicates');
});

test('failed destination receipt is recorded as failed', async () => {
  // Checkpoint is past block 14 now — seed inside the unscanned range.
  seedLog(20, '0x' + '88'.repeat(32), '0x0');
  head = 30; // advance the tip so block 20 is behind the confirmation depth
  await indexer.tick();
  const rows = await db.query<{ status: string }>('SELECT status FROM contract_events WHERE tx_hash = ?', [
    '0x' + '88'.repeat(32),
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'failed');
});

test('confirmations depth keeps the safe head behind the tip', async () => {
  const cp = await loadCheckpoint<{ lastScanned: number; started: boolean }>(db, 'sepolia-indexer', { lastScanned: -1, started: false });
  // config.sepolia.confirmations defaults to 6 in tests.
  assert.ok(cp.lastScanned <= head - 6, `safe head must lag tip by confirmations (${cp.lastScanned} vs ${head})`);
});
