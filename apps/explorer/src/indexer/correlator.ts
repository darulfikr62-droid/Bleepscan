/**
 * Interchain correlation engine (PRD §7).
 *
 * Joins side A (BLEEP Connect intent lifecycle from `/rpc/connect/intent/{id}`)
 * with side B (Sepolia `IntentFulfilled` events + receipts) into a single
 * lifecycle record per message id.
 *
 * Hard rule (PRD §7.3): a destination transaction is NEVER reported as
 * completed because the source succeeded — completion requires independently
 * observed destination evidence (event + successful receipt).
 */
import type { Db } from '../db/index.js';
import { config } from '../config.js';
import { logger } from '../log.js';
import type { BleepClient, ConnectLifecycle, IntentStatus } from '../clients/bleep.js';
import type { EthClient } from '../clients/eth.js';
import { saveCheckpoint } from './state.js';

const log = logger('correlator');

// ── Pure status resolution (unit-tested) ──────────────────────────────────────

export type SourceStage = 'none' | 'created' | 'pending' | 'confirmed' | 'verified' | 'settled' | 'failed' | 'expired';
export interface DestEvidence {
  /** True when a destination event/receipt was observed by THIS indexer. */
  observed: boolean;
  receipt: 'none' | 'pending' | 'success' | 'failed';
}

/** Map raw BLEEP Connect lifecycle to a coarse source stage. */
export function sourceStageOf(status: string | null | undefined): SourceStage {
  switch (status) {
    case 'Created':
      return 'created';
    case 'EscrowLocked':
    case 'AuctionOpen':
    case 'BidAccepted':
    case 'ExecutionStarted':
      return 'pending';
    case 'ExecutionCompleted':
      return 'confirmed';
    case 'ZKProofPending':
    case 'ZKProofVerified':
      return 'verified';
    case 'Settled':
      return 'settled';
    case 'Failed':
      return 'failed';
    case 'Expired':
      return 'expired';
    case 'Refunded':
      return 'failed';
    default:
      return 'none';
  }
}

/**
 * Overall lifecycle status. Order matters:
 * 1. completed  — destination independently verified AND source reached the
 *    confirmation stages (or expiry arrived after delivery)
 * 2. failed     — either side failed (source failure wins even if the
 *    destination later shows success — both raw facts stay visible)
 * 3. expired    — source expired without destination delivery
 * 4. relayed    — destination evidence exists (event or receipt observed)
 * 5. verified   — source proof/settlement reached without destination evidence
 * 6. confirmed / pending / submitted — source-only progress
 */
export function resolveInterchainStatus(src: SourceStage, dest: DestEvidence): string {
  if (
    dest.receipt === 'success' &&
    (src === 'confirmed' || src === 'verified' || src === 'settled' || src === 'expired')
  ) {
    return 'completed';
  }
  if (dest.receipt === 'failed' || src === 'failed') {
    return 'failed';
  }
  if (dest.observed || dest.receipt === 'success') {
    return 'relayed';
  }
  if (src === 'expired') {
    return 'expired';
  }
  if (src === 'settled' || src === 'verified') {
    return 'verified';
  }
  if (src === 'confirmed') return 'confirmed';
  if (src === 'pending') return 'pending';
  return 'submitted';
}

// ── Correlator worker ─────────────────────────────────────────────────────────

export interface InterchainRow {
  intent_id: string;
  source_network: string;
  dest_network: string;
  status: string;
  source_status: string | null;
  dest_status: string | null;
  source_tx_hash: string | null;
  dest_tx_hash: string | null;
  source_block: number | null;
  dest_block: number | null;
  sender: string | null;
  recipient: string | null;
  amount: string | null;
  min_dest_amount: string | null;
  created_at: number | null;
  updated_at: number;
  completed_at: number | null;
  failure_reason: string | null;
  raw_source: string | null;
  raw_dest: string | null;
}

const TERMINAL = new Set(['completed', 'failed', 'expired']);

export class Correlator {
  constructor(
    private readonly db: Db,
    private readonly bleep: BleepClient,
    private readonly eth: EthClient,
  ) {}

  async tick(): Promise<number> {
    let touched = 0;

    // 1. Discover new intents from the node's pending pool (side A).
    const pending = await this.bleep.pendingIntents();
    for (const intent of pending.intents) {
      const exists = await this.db.query<{ n: number }>(
        'SELECT COUNT(*) as n FROM interchain_messages WHERE intent_id = ?',
        [intent.intent_id],
      );
      if ((exists[0]?.n ?? 0) === 0) {
        const now = Date.now();
        await this.db.run(
          `INSERT INTO interchain_messages
             (intent_id, source_network, dest_network, direction, status, source_status, sender, recipient, amount, min_dest_amount, created_at, updated_at, raw_source)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT (intent_id) DO NOTHING`,
          [
            intent.intent_id,
            intent.source_chain || 'bleep',
            intent.dest_chain || 'ethereum',
            `${intent.source_chain || 'bleep'}->${intent.dest_chain || 'ethereum'}`,
            'submitted',
            'Created',
            intent.sender_address,
            intent.recipient_address,
            intent.source_amount,
            intent.min_dest_amount,
            intent.created_at * 1000,
            now,
            JSON.stringify(intent),
          ],
        );
        touched++;
        log.info('interchain message discovered', { intent_id: intent.intent_id });
      }
    }

    // 2. Refresh every non-terminal message.
    const rows = await this.db.query<InterchainRow>(
      `SELECT * FROM interchain_messages WHERE status NOT IN ('completed','failed','expired') ORDER BY updated_at ASC`,
    );
    for (const row of rows) {
      if (await this.refreshRow(row)) touched++;
    }

    // 3. Adopt destination-only events (seen on Sepolia, source unknown yet).
    const orphans = await this.db.query<{ intent_id: string }>(
      `SELECT DISTINCT e.intent_id FROM contract_events e
       WHERE e.intent_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM interchain_messages m WHERE m.intent_id = e.intent_id)`,
    );
    for (const o of orphans) {
      const now = Date.now();
      await this.db.run(
        `INSERT INTO interchain_messages
           (intent_id, source_network, dest_network, direction, status, source_status, dest_status, updated_at)
         VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT (intent_id) DO NOTHING`,
        [o.intent_id, 'bleep', 'ethereum', 'bleep->ethereum', 'relayed', null, 'observed', now],
      );
      touched++;
      log.warn('destination-only message adopted (source not yet seen)', { intent_id: o.intent_id });
    }

    // Adopted rows need the same refresh pass — run once more if new arrived.
    if (orphans.length > 0) {
      const rows2 = await this.db.query<InterchainRow>(
        `SELECT * FROM interchain_messages WHERE status NOT IN ('completed','failed','expired')`,
      );
      for (const row of rows2) {
        if (await this.refreshRow(row)) touched++;
      }
    }

    await saveCheckpoint(this.db, 'correlator', { last_run: Date.now() }, touched);
    return touched;
  }

  /** Re-evaluate one message against both networks. Returns true if changed. */
  private async refreshRow(row: InterchainRow): Promise<boolean> {
    // Side A: BLEEP Connect lifecycle.
    let sourceStatus: string | null = row.source_status;
    let detail: Record<string, unknown> = {};
    try {
      const st: IntentStatus = await this.bleep.intentStatus(row.intent_id);
      sourceStatus = st.status;
      detail = st.detail ?? {};
    } catch (err) {
      const status = err && typeof err === 'object' && 'status' in err ? (err as { status: number }).status : 0;
      if (status === 404 || status === 400) {
        // 404 = intent unknown to the node; 400 = malformed intent id (the node
        // parses ids strictly since bleep-rpc 279577b). Both are permanent —
        // keep last observation; with no destination evidence and an old record,
        // surface failure instead of retrying forever.
        if (!row.dest_status && row.created_at && Date.now() - row.created_at > 15 * 60_000) {
          sourceStatus = 'Failed';
          detail = {
            reason: status === 400 ? 'source intent id invalid on node' : 'source intent not found on node',
          };
        }
      } else {
        throw err; // transient upstream error → supervised backoff
      }
    }

    // Side B: Sepolia evidence — event first, then receipt of the claimed dest tx.
    const events = await this.db.query<{
      tx_hash: string; block_number: number; status: string | null; params: string | null; event_name: string;
    }>(
      `SELECT tx_hash, block_number, status, params, event_name FROM contract_events
       WHERE intent_id = ? ORDER BY block_number ASC LIMIT 5`,
      [row.intent_id],
    );

    let dest: DestEvidence = { observed: false, receipt: 'none' };
    let destTx = row.dest_tx_hash ?? (typeof detail.dest_tx === 'string' ? (detail.dest_tx as string) : null);
    let destBlock = row.dest_block;
    let destStatus = row.dest_status;

    if (events.length > 0) {
      const successEvent = events.find((e) => e.event_name === 'IntentFulfilled' && e.status === 'success');
      const failedEvent = events.find((e) => e.status === 'failed');
      dest = {
        observed: true,
        receipt: successEvent ? 'success' : failedEvent ? 'failed' : 'pending',
      };
      destTx = successEvent?.tx_hash ?? events[0].tx_hash;
      destBlock = successEvent?.block_number ?? events[0].block_number;
      destStatus = successEvent ? 'IntentFulfilled' : events[0].event_name;
    } else if (destTx) {
      // Source claims a destination tx — verify it independently on Sepolia.
      try {
        const receipt = await this.eth.getTransactionReceipt(destTx);
        if (receipt) {
          dest = { observed: true, receipt: receipt.status === '0x1' ? 'success' : 'failed' };
          destBlock = Number.parseInt(receipt.blockNumber, 16);
          destStatus = receipt.status === '0x1' ? 'receipt:success' : 'receipt:failed';
        }
      } catch (err) {
        log.debug('dest receipt lookup failed', { intent_id: row.intent_id, err: String(err) });
      }
    }

    const stage = sourceStageOf(sourceStatus);
    const status = resolveInterchainStatus(stage, dest);

    const sourceTx = typeof detail.escrow_tx === 'string' ? (detail.escrow_tx as string) : row.source_tx_hash;
    const now = Date.now();
    const completedAt = status === 'completed' ? (row.completed_at ?? now) : row.completed_at;
    const failureReason =
      status === 'failed'
        ? (typeof detail.reason === 'string' ? (detail.reason as string) : row.failure_reason ?? 'destination execution failed')
        : status === 'expired'
          ? (row.failure_reason ?? 'intent expired')
          : row.failure_reason;

    const changed =
      status !== row.status ||
      sourceStatus !== row.source_status ||
      destStatus !== row.dest_status ||
      destTx !== row.dest_tx_hash ||
      destBlock !== row.dest_block;

    if (changed) {
      await this.db.run(
        `UPDATE interchain_messages SET
           status = ?, source_status = ?, dest_status = ?, source_tx_hash = ?, dest_tx_hash = ?,
           source_block = ?, dest_block = ?, updated_at = ?, completed_at = ?, failure_reason = ?,
           raw_source = ?, raw_dest = ?
         WHERE intent_id = ?`,
        [
          status,
          sourceStatus,
          destStatus,
          sourceTx,
          destTx,
          row.source_block,
          destBlock,
          now,
          completedAt,
          failureReason,
          detail && Object.keys(detail).length ? JSON.stringify({ status: sourceStatus, detail }) : row.raw_source,
          events.length ? JSON.stringify(events) : row.raw_dest,
          row.intent_id,
        ],
      );
      log.info('interchain status updated', {
        intent_id: row.intent_id,
        from: row.status,
        to: status,
        source: sourceStatus,
        dest: destStatus ?? 'none',
      });
    }
    return changed;
  }
}

export type { ConnectLifecycle };
