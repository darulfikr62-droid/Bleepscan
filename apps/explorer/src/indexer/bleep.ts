/**
 * BLEEP block indexer (PRD §5).
 *
 * Sequential, idempotent, checkpointed ingestion of the canonical chain from
 * the audited bleep-rpc REST surface. Never participates in consensus; only
 * reads. Every block is applied in a single transaction so a crash mid-way
 * re-applies cleanly (INSERT ... ON CONFLICT DO NOTHING + counter increments
 * guarded by insert change-counts).
 */
import type { Db } from '../db/index.js';
import { config } from '../config.js';
import { logger } from '../log.js';
import type { BleepClient, BlockSummary, Tx } from '../clients/bleep.js';
import { loadCheckpoint, saveCheckpoint } from './state.js';

const log = logger('bleep-indexer');

export interface BleepCheckpoint {
  lastHeight: number;
  gaps: { from: number; to: number; detected_at: number }[];
  reindexed: number;
}

const FALLBACK: BleepCheckpoint = { lastHeight: -1, gaps: [], reindexed: 0 };

export class BleepIndexer {
  private ticks = 0;

  constructor(
    private readonly db: Db,
    private readonly client: BleepClient,
  ) {}

  async tick(): Promise<number> {
    this.ticks++;
    const cp = await loadCheckpoint<BleepCheckpoint>(this.db, 'bleep-indexer', FALLBACK);
    const health = await this.client.health();
    const latest = health.height;
    let processed = 0;

    // 1. Sequential catch-up in bounded windows (node list is newest-first).
    let next = cp.lastHeight + 1;
    while (next <= latest) {
      const windowEnd = Math.min(next + config.indexer.batchBlocks - 1, latest);
      const page = await this.client.blocks(config.indexer.batchBlocks, windowEnd + 1);
      const wanted = page.blocks
        .filter((b) => b.height >= next && b.height <= windowEnd)
        .sort((a, b) => a.height - b.height);

      if (wanted.length === 0) {
        // Window returned nothing below `latest`: node history window lost the
        // range (in-memory chain restart) → record the gap, do not fabricate.
        const probe = await this.client.block(next).catch((err) => {
          if (err && typeof err === 'object' && 'status' in err && (err as { status: number }).status === 404) return null;
          throw err;
        });
        if (probe === null) {
          log.warn('history gap detected', { from: next, to: windowEnd });
          await this.recordGap(next, windowEnd);
          next = windowEnd + 1;
          continue;
        }
        // Block exists but window pagination missed it — fetch directly.
        await this.ingestBlock(probe.block, probe.transactions);
        processed++;
        next = probe.block.height + 1;
        continue;
      }

      // The node returns every retained block in the window; anything skipped
      // between the cursor and the next available height is missing upstream →
      // record the gap (checked per block so partial windows are covered).
      for (const summary of wanted) {
        if (summary.height > next) {
          log.warn('history gap detected', { from: next, to: summary.height - 1 });
          await this.recordGap(next, summary.height - 1);
          next = summary.height;
        }
        const detail = await this.client.block(summary.height);
        // Consistency check: list vs detail must agree (reconciliation).
        if (detail.block.hash !== summary.hash) {
          log.warn('block hash mismatch between list and detail', {
            height: summary.height,
            list: summary.hash,
            detail: detail.block.hash,
          });
        }
        await this.ingestBlock(detail.block, detail.transactions);
        processed++;
        next = detail.block.height + 1;
      }
    }

    // 2. Periodic reconciliation of recent rows against the node (PRD §5.2).
    if (this.ticks % config.indexer.reconcileEveryTicks === 0 && cp.lastHeight >= 0) {
      processed += await this.reconcile(cp);
    }

    // 3. Validators snapshot (idempotent upsert).
    processed += await this.syncValidators();

    // 4. Network stats snapshot.
    await this.snapshotStats(health.blocks_per_min_5m);

    // lastHeight advances inside ingestBlock's transactional checkpoint; this
    // final save records success + processed-row accounting for the tick.
    await saveCheckpoint(this.db, 'bleep-indexer', await this.currentCheckpoint(), processed);
    return processed;
  }

  private async currentCheckpoint(): Promise<BleepCheckpoint> {
    return loadCheckpoint<BleepCheckpoint>(this.db, 'bleep-indexer', FALLBACK);
  }

  /** Persist a detected history gap without touching lastHeight. */
  private async recordGap(from: number, to: number): Promise<void> {
    const cur = await this.currentCheckpoint();
    cur.gaps.push({ from, to, detected_at: Date.now() });
    await saveCheckpoint(this.db, 'bleep-indexer', cur, 0);
  }

  /** Apply one block atomically: block + txs + accounts + receipt + checkpoint. */
  private async ingestBlock(block: BlockSummary, txs: Tx[]): Promise<void> {
    const now = Date.now();
    await this.db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO blocks (height, hash, previous_hash, tx_count, epoch, timestamp, proposer, merkle_root, consensus_mode, protocol_version, shard_id, indexed_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT (height) DO UPDATE SET
           hash = excluded.hash, previous_hash = excluded.previous_hash, tx_count = excluded.tx_count,
           epoch = excluded.epoch, timestamp = excluded.timestamp, proposer = excluded.proposer,
           merkle_root = excluded.merkle_root, consensus_mode = excluded.consensus_mode,
           protocol_version = excluded.protocol_version, shard_id = excluded.shard_id,
           indexed_at = excluded.indexed_at`,
        [
          block.height, block.hash, block.previous_hash ?? null, block.tx_count,
          block.epoch ?? null, block.timestamp, block.proposer ?? null, block.merkle_root ?? null,
          block.consensus_mode ?? null, block.protocol_version ?? null, block.shard_id ?? null, now,
        ],
      );

      for (let i = 0; i < txs.length; i++) {
        const t = txs[i];
        const inserted = await tx.run(
          `INSERT INTO transactions (hash, block_height, chain_id, sender, receiver, amount, timestamp, nonce, tx_index, indexed_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT (hash) DO NOTHING`,
          [t.hash, t.block_height ?? block.height, t.chain_id ?? null, t.sender, t.receiver,
           t.amount, t.timestamp, t.nonce ?? null, i, now],
        );
        if (inserted > 0) {
          // Counters only move when the tx row is new → reprocessing is a no-op.
          const applyAccount = async (addr: string, sent: number, rec: number) => {
            await tx.run(
              `INSERT INTO accounts (address, balance, nonce, first_seen_height, last_seen_height, tx_count, sent_count, received_count, updated_at)
               VALUES (?, NULL, NULL, ?, ?, 1, ?, ?, ?)
               ON CONFLICT (address) DO UPDATE SET
                 last_seen_height = CASE WHEN excluded.last_seen_height > COALESCE(accounts.last_seen_height, 0)
                                         THEN excluded.last_seen_height ELSE COALESCE(accounts.last_seen_height, 0) END,
                 first_seen_height = CASE WHEN accounts.first_seen_height IS NULL OR excluded.first_seen_height < accounts.first_seen_height
                                          THEN excluded.first_seen_height ELSE accounts.first_seen_height END,
                 tx_count = accounts.tx_count + 1,
                 sent_count = accounts.sent_count + excluded.sent_count,
                 received_count = accounts.received_count + excluded.received_count,
                 updated_at = excluded.updated_at`,
              [addr, block.height, block.height, sent, rec, now],
            );
          };
          if (t.sender === t.receiver) {
            await applyAccount(t.sender, 1, 1);
          } else {
            await applyAccount(t.sender, 1, 0);
            await applyAccount(t.receiver, 0, 1);
          }

          if (config.indexer.fetchReceipts) {
            try {
              const r = await this.client.receipt(t.hash);
              await tx.run(
                `INSERT INTO transaction_receipts (transaction_hash, status, execution_status, block_height, block_hash, transaction_index, confirmations, state_root, indexed_at)
                 VALUES (?,?,?,?,?,?,?,?,?)
                 ON CONFLICT (transaction_hash) DO UPDATE SET
                   status = excluded.status, execution_status = excluded.execution_status,
                   block_height = excluded.block_height, block_hash = excluded.block_hash,
                   transaction_index = excluded.transaction_index, confirmations = excluded.confirmations,
                   state_root = excluded.state_root, indexed_at = excluded.indexed_at`,
                [r.transaction_hash, r.status, r.execution_status, r.block_height, r.block_hash,
                 r.transaction_index, r.confirmations, r.state_root ?? null, now],
              );
            } catch (err) {
              // Receipt unavailable (pending/reorg) — tx row remains authoritative.
              log.debug('receipt fetch failed', { hash: t.hash, err: String(err) });
            }
          }
        }
      }

      // Checkpoint advances inside the same transaction as the data.
      const cp = await loadCheckpoint<BleepCheckpoint>(tx, 'bleep-indexer', FALLBACK);
      cp.lastHeight = Math.max(cp.lastHeight, block.height);
      await saveCheckpoint(tx, 'bleep-indexer', cp, 0);
    });
  }

  /** Compare recent stored blocks with the node; repair inconsistencies. */
  private async reconcile(cp: BleepCheckpoint): Promise<number> {
    const from = Math.max(0, cp.lastHeight - 9);
    let repaired = 0;
    for (let h = from; h <= cp.lastHeight; h++) {
      const rows = await this.db.query<{ hash: string }>('SELECT hash FROM blocks WHERE height = ?', [h]);
      if (rows.length === 0) continue;
      try {
        const detail = await this.client.block(h);
        if (detail.block.hash !== rows[0].hash) {
          log.warn('reorg/inconsistency detected — reindexing height', {
            height: h,
            stored: rows[0].hash,
            node: detail.block.hash,
          });
          await this.db.run('DELETE FROM transactions WHERE block_height = ?', [h]);
          await this.db.run('DELETE FROM blocks WHERE height = ?', [h]);
          await this.ingestBlock(detail.block, detail.transactions);
          repaired++;
        }
      } catch (err) {
        if (err && typeof err === 'object' && 'status' in err && (err as { status: number }).status === 404) {
          log.warn('stored block missing on node', { height: h });
        } else {
          throw err;
        }
      }
    }
    if (repaired > 0) cp.reindexed += repaired;
    return repaired;
  }

  private async syncValidators(): Promise<number> {
    const snap = await this.client.validators();
    const now = Date.now();
    await this.db.transaction(async (tx) => {
      for (const v of snap.validators) {
        await tx.run(
          `INSERT INTO validators (id, stake, status, reputation, joined_epoch, total_slashed, can_participate, updated_at)
           VALUES (?,?,?,?,?,?,?,?)
           ON CONFLICT (id) DO UPDATE SET
             stake = excluded.stake, status = excluded.status, reputation = excluded.reputation,
             joined_epoch = excluded.joined_epoch, total_slashed = excluded.total_slashed,
             can_participate = excluded.can_participate, updated_at = excluded.updated_at`,
          [v.id, v.stake, v.status, v.reputation, v.joined_epoch, v.total_slashed,
           v.can_participate ? 1 : 0, now],
        );
      }
    });
    return snap.validators.length;
  }

  private async snapshotStats(blocksPerMin: number): Promise<void> {
    const now = Date.now();
    // At most one snapshot per 5s.
    const recent = await this.db.query<{ c: number }>(
      'SELECT COUNT(*) as c FROM network_stats WHERE ts > ?',
      [now - 5000],
    );
    if (recent[0]?.c > 0) return;

    const tip = await this.db.query<{ h: number | null }>('SELECT MAX(height) as h FROM blocks');
    const totalTx = await this.db.query<{ c: number }>('SELECT COUNT(*) as c FROM transactions');
    const valCount = await this.db.query<{ c: number }>('SELECT COUNT(*) as c FROM validators');
    const totalStake = await this.db.query<{ s: string | null }>('SELECT SUM(CAST(stake AS DECIMAL)) as s FROM validators').catch(() => [{ s: null }]);
    const avg = await this.db.query<{ a: number | null }>(
      `SELECT AVG(delta) as a FROM (
         SELECT timestamp - LAG(timestamp) OVER (ORDER BY height) as delta
         FROM blocks WHERE height > (SELECT MAX(height) - 20 FROM blocks)
       ) WHERE delta IS NOT NULL`,
    ).catch(() => [{ a: null }]);

    let circulating: string | null = null;
    try {
      const supply = await this.client.supply();
      circulating = supply.circulating_supply;
    } catch {
      /* economics subsystem may be offline — stats still recorded */
    }

    await this.db.run(
      `INSERT INTO network_stats (ts, latest_height, total_transactions, validator_count, total_stake, avg_block_time_ms, blocks_per_min, circulating_supply, source)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [now, tip[0]?.h ?? 0, totalTx[0]?.c ?? 0, valCount[0]?.c ?? 0,
       totalStake[0]?.s != null ? String(Math.round(Number(totalStake[0].s))) : null,
       avg[0]?.a != null ? Math.round(Number(avg[0].a) * 1000) : null,
       blocksPerMin, circulating, config.bleep.mode],
    );
  }
}
