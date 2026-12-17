/**
 * PRD §12.2 — indexer: genesis indexing, sequential processing, duplicate
 * prevention, restart recovery, checkpointing, gap detection.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Env must be set before any module that reads config is evaluated — ESM
// hoists static imports, so config-dependent modules are loaded dynamically.
process.env.DATABASE_FILE = `data/test-bleep-${process.pid}.sqlite`;
process.env.INDEXER_FETCH_RECEIPTS = 'true';
process.env.LOG_LEVEL = 'error';

const { createDb } = await import('../src/db/index.js');
const { BleepIndexer } = await import('../src/indexer/bleep.js');
const { loadCheckpoint } = await import('../src/indexer/state.js');
type Db = import('../src/db/index.js').Db;
type BleepClient = import('../src/clients/bleep.js').BleepClient;
type BlockSummary = import('../src/clients/bleep.js').BlockSummary;
type Health = import('../src/clients/bleep.js').Health;
type Tx = import('../src/clients/bleep.js').Tx;
type ValidatorInfo = import('../src/clients/bleep.js').ValidatorInfo;

// ── fake chain ────────────────────────────────────────────────────────────────

interface FakeChain {
  height: number;
  blocks: Map<number, { summary: BlockSummary; txs: Tx[] }>;
  missing: Set<number>;
}

const chain: FakeChain = { height: -1, blocks: new Map(), missing: new Set() };

/** Fixed-width fake hashes — padded suffixes must never merge (hash-1 vs hash-10). */
function fakeHash(height: number): string {
  return `hash-${String(height).padStart(12, '0')}`.padEnd(64, '0');
}

function addBlock(height: number): void {
  const hash = fakeHash(height);
  const prev = height === 0 ? '0'.repeat(64) : fakeHash(height - 1);
  const summary: BlockSummary = {
    height,
    hash,
    previous_hash: prev,
    tx_count: height === 0 ? 0 : 2,
    epoch: 0,
    timestamp: 1_700_000_000 + height,
    proposer: 'BLEEP1' + 'ab'.repeat(20),
    merkle_root: `merkle-${height}`,
    consensus_mode: 'PoS',
    protocol_version: 6,
    shard_id: 0,
  };
  const txs: Tx[] =
    height === 0
      ? []
      : [0, 1].map((i) => ({
          hash: `tx-${String(height).padStart(10, '0')}-${i}`.padEnd(64, 'f'),
          block_height: height,
          chain_id: 'BLEEP-PreTestnet-001',
          sender: i === 0 ? 'BLEEP1' + 'aa'.repeat(20) : 'BLEEP1' + 'cc'.repeat(20),
          receiver: i === 0 ? 'BLEEP1' + 'cc'.repeat(20) : 'BLEEP1' + 'aa'.repeat(20),
          amount: '1000000',
          timestamp: 1_700_000_000 + height,
          nonce: i,
        }));
  chain.blocks.set(height, { summary, txs });
  chain.height = Math.max(chain.height, height);
}

function makeClient(): BleepClient {
  return {
    url: 'fake://bleep',
    health: async (): Promise<Health> => ({
      status: 'ok',
      height: chain.height,
      peers: 4,
      tip_hash: null,
      tip_age_secs: 0,
      blocks_per_min_5m: 60,
      chain_id: 'BLEEP-PreTestnet-001',
      uptime_secs: 1,
      version: 'test',
    }),
    blocks: async (limit: number, before?: number) => {
      const arr = [...chain.blocks.values()]
        .map((b) => b.summary)
        .filter((b) => (before === undefined || b.height < before) && !chain.missing.has(b.height))
        .sort((a, b) => b.height - a.height)
        .slice(0, limit);
      return { blocks: arr, latest_height: chain.height };
    },
    block: async (id: string | number) => {
      const h = typeof id === 'number' ? id : Number(id);
      const entry = chain.blocks.get(h);
      if (!entry || chain.missing.has(h)) {
        const err = new Error(`Block '${id}' not found.`) as Error & { status: number };
        err.status = 404;
        throw err;
      }
      return { block: entry.summary, transactions: entry.txs };
    },
    transactions: async () => ({ transactions: [] }),
    transaction: async () => {
      throw new Error('not used');
    },
    receipt: async (hash: string) => {
      const m = /^tx-(\d+)-(\d+)/.exec(hash);
      const height = m ? Number(m[1]) : 0;
      return {
        transaction_hash: hash,
        status: 'finalized',
        execution_status: 'success',
        block_height: height,
        block_hash: fakeHash(height),
        transaction_index: m ? Number(m[2]) : 0,
        confirmations: Math.max(1, chain.height - height + 1),
        state_root: 'root',
        transaction: chain.blocks.get(height)?.txs[0] as Tx,
      };
    },
    address: async (address: string) => ({ address, balance: '0', nonce: 0, block_height: chain.height }),
    validators: async (): Promise<{ validators: ValidatorInfo[]; count: number; total_stake: string }> => ({
      validators: [
        {
          id: 'BLEEP1' + 'ab'.repeat(20),
          stake: '1000',
          status: 'Active',
          reputation: 99,
          joined_epoch: 0,
          total_slashed: '0',
          can_participate: true,
        },
      ],
      count: 1,
      total_stake: '1000',
    }),
    supply: async () => ({
      circulating_supply: '1',
      total_minted: '2',
      total_burned: '0',
      last_epoch: 0,
      current_base_fee: '1000',
    }),
    pendingIntents: async () => ({ intents: [], count: 0 }),
    intentStatus: async () => {
      throw new Error('not used');
    },
  } as unknown as BleepClient;
}

// ── tests ─────────────────────────────────────────────────────────────────────

const db: Db = createDb();
const client = makeClient();
const indexer = new BleepIndexer(db, client);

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

test('genesis + sequential ingest of blocks 0..9', async () => {
  for (let h = 0; h <= 9; h++) addBlock(h);
  const rows = await indexer.tick();
  assert.ok(rows >= 10, `expected >=10 rows processed, got ${rows}`);

  const blocks = await db.query<{ c: number }>('SELECT COUNT(*) as c FROM blocks');
  assert.equal(Number(blocks[0].c), 10);
  const txs = await db.query<{ c: number }>('SELECT COUNT(*) as c FROM transactions');
  assert.equal(Number(txs[0].c), 18); // blocks 1..9 × 2
  const receipts = await db.query<{ c: number }>('SELECT COUNT(*) as c FROM transaction_receipts');
  assert.equal(Number(receipts[0].c), 18);

  const cp = await loadCheckpoint<{ lastHeight: number }>(db, 'bleep-indexer', { lastHeight: -1 });
  assert.equal(cp.lastHeight, 9);
});

test('idempotent: reprocessing the same range changes nothing', async () => {
  const before = {
    blocks: Number((await db.query<{ c: number }>('SELECT COUNT(*) as c FROM blocks'))[0].c),
    txs: Number((await db.query<{ c: number }>('SELECT COUNT(*) as c FROM transactions'))[0].c),
    sender: await db.query<{ tx_count: number; sent_count: number }>(
      'SELECT tx_count, sent_count FROM accounts WHERE address = ?',
      ['BLEEP1' + 'aa'.repeat(20)],
    ),
  };

  // Rewind checkpoint to force a full re-ingest of the same blocks.
  await db.run('UPDATE indexer_state SET checkpoint = ? WHERE name = ?', [JSON.stringify({ lastHeight: -1, gaps: [], reindexed: 0 }), 'bleep-indexer']);
  await indexer.tick();

  const afterBlocks = Number((await db.query<{ c: number }>('SELECT COUNT(*) as c FROM blocks'))[0].c);
  const afterTxs = Number((await db.query<{ c: number }>('SELECT COUNT(*) as c FROM transactions'))[0].c);
  const sender = await db.query<{ tx_count: number; sent_count: number }>(
    'SELECT tx_count, sent_count FROM accounts WHERE address = ?',
    ['BLEEP1' + 'aa'.repeat(20)],
  );

  assert.equal(afterBlocks, before.blocks, 'block count must not change');
  assert.equal(afterTxs, before.txs, 'tx count must not change');
  assert.deepEqual(sender[0], before.sender[0], 'account counters must not double-count');
});

test('restart recovery: new indexer instance resumes from checkpoint', async () => {
  for (let h = 10; h <= 14; h++) addBlock(h);
  const fresh = new BleepIndexer(db, client); // simulates process restart
  await fresh.tick();
  const blocks = await db.query<{ h: number }>('SELECT MAX(height) as h FROM blocks');
  assert.equal(Number(blocks[0].h), 14);
  const cp = await loadCheckpoint<{ lastHeight: number }>(db, 'bleep-indexer', { lastHeight: -1 });
  assert.equal(cp.lastHeight, 14);
});

test('missing upstream heights are recorded as gaps, not fabricated', async () => {
  // Blocks 15..19 exist, but 16 and 17 are lost upstream (node restart window).
  for (let h = 15; h <= 19; h++) addBlock(h);
  chain.missing.add(16);
  chain.missing.add(17);

  await indexer.tick();

  const stored = await db.query<{ h: number }>('SELECT height as h FROM blocks WHERE height BETWEEN 15 AND 19 ORDER BY h');
  const heights = stored.map((r) => Number(r.h));
  assert.deepEqual(heights, [15, 18, 19], 'missing heights must not be invented');

  const cp = await loadCheckpoint<{ lastHeight: number; gaps: { from: number; to: number }[] }>(
    db,
    'bleep-indexer',
    { lastHeight: -1, gaps: [] },
  );
  assert.equal(cp.lastHeight, 19, 'checkpoint advances past the gap');
  assert.ok(
    cp.gaps.some((g) => g.from === 16 && g.to === 17),
    `gap 16..17 must be recorded, got ${JSON.stringify(cp.gaps)}`,
  );

  chain.missing.delete(16);
  chain.missing.delete(17);
});

test('validators and network stats are snapshotted', async () => {
  const vals = await db.query<{ c: number }>('SELECT COUNT(*) as c FROM validators');
  assert.ok(Number(vals[0].c) >= 1);
  const stats = await db.query<{ c: number }>('SELECT COUNT(*) as c FROM network_stats');
  assert.ok(Number(stats[0].c) >= 1, 'at least one stats snapshot');
});
