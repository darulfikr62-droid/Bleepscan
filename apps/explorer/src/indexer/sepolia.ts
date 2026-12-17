/**
 * Sepolia indexing service (PRD §6): watches the BLEEP Connect fulfillment
 * contract (`BleepFulfill.IntentFulfilled` / `EmergencyWithdraw`) over a plain
 * JSON-RPC endpoint, verifies each event against its transaction receipt, and
 * stores searchable contract history. Identical code path for live Sepolia
 * and the bundled fixture feed.
 */
import type { Db } from '../db/index.js';
import { config } from '../config.js';
import { logger } from '../log.js';
import {
  decodeEmergencyWithdraw,
  decodeIntentFulfilled,
  EMERGENCY_WITHDRAW_TOPIC,
  INTENT_FULFILLED_TOPIC,
  type EthClient,
  type Log,
} from '../clients/eth.js';
import { loadCheckpoint, saveCheckpoint } from './state.js';

const log = logger('sepolia-indexer');

export interface SepoliaCheckpoint {
  lastScanned: number; // exclusive upper bound handled as "fully scanned through"
  started: boolean;
}

const FALLBACK: SepoliaCheckpoint = { lastScanned: -1, started: false };
const WINDOW = 500;
const INITIAL_LOOKBACK = 2000;

export class SepoliaIndexer {
  constructor(
    private readonly db: Db,
    private readonly eth: EthClient,
  ) {}

  /** Resolve the contract to watch: configured address, or sim's address. */
  private async resolveContract(): Promise<string | undefined> {
    if (config.sepolia.contract) return config.sepolia.contract;
    if (config.sepolia.mode === 'fixture') {
      try {
        const res = await fetch(`${config.sepolia.url}/sim/status`, { signal: AbortSignal.timeout(5000) });
        if (res.ok) {
          const body = (await res.json()) as { contract?: string };
          if (body.contract) return body.contract;
        }
      } catch {
        /* sim not up yet — caller retries */
      }
      return undefined;
    }
    // Live mode without a configured address: fall back to topic-only filtering.
    return undefined;
  }

  async tick(): Promise<number> {
    const contract = await this.resolveContract();
    if (config.sepolia.mode === 'live' && !config.sepolia.contract) {
      log.warn('BLEEP_CONNECT_CONTRACT not set — scanning by event topic only');
    }

    const headHex = await this.eth.blockNumber();
    const head = Number.parseInt(headHex, 16);
    const safeHead = head - config.sepolia.confirmations;

    let cp = await loadCheckpoint<SepoliaCheckpoint>(this.db, 'sepolia-indexer', FALLBACK);
    if (!cp.started) {
      cp = { lastScanned: Math.max(-1, safeHead - INITIAL_LOOKBACK), started: true };
      log.info('initializing scan window', { from: cp.lastScanned + 1, to: safeHead });
    }

    let processed = 0;
    while (cp.lastScanned < safeHead) {
      const from = cp.lastScanned + 1;
      const to = Math.min(from + WINDOW - 1, safeHead);
      const logs = await this.eth.getLogs({
        fromBlock: '0x' + from.toString(16),
        toBlock: '0x' + to.toString(16),
        ...(contract ? { address: contract } : {}),
        topics: [[INTENT_FULFILLED_TOPIC, EMERGENCY_WITHDRAW_TOPIC]],
      });

      // Cache block timestamps for the window (one eth call per block with events).
      const tsCache = new Map<number, number>();
      const blockTimestamp = async (blockHex: string): Promise<number | null> => {
        const bn = Number.parseInt(blockHex, 16);
        if (tsCache.has(bn)) return tsCache.get(bn)!;
        const blk = await this.eth.getBlockByNumber('0x' + bn.toString(16));
        const ts = blk ? Number.parseInt(blk.timestamp, 16) : null;
        if (ts !== null) tsCache.set(bn, ts);
        return ts;
      };

      await this.db.transaction(async (tx) => {
        for (const logEntry of logs) {
          if (logEntry.removed) {
            await tx.run(
              'DELETE FROM contract_events WHERE network = ? AND tx_hash = ? AND log_index = ?',
              ['sepolia', logEntry.transactionHash, Number.parseInt(logEntry.logIndex, 16)],
            );
            processed++;
            continue;
          }
          const decoded =
            decodeIntentFulfilled(logEntry) ?? decodeEmergencyWithdraw(logEntry);
          if (!decoded) continue;
          const eventName = 'intentId' in decoded ? 'IntentFulfilled' : 'EmergencyWithdraw';

          // Independent verification: event + receipt status (PRD §6.1, §7.3).
          const receipt = await this.eth.getTransactionReceipt(logEntry.transactionHash);
          const status = receipt?.status === '0x1' ? 'success' : receipt ? 'failed' : 'unknown';
          const ts = await blockTimestamp(logEntry.blockNumber);

          const inserted = await tx.run(
            `INSERT INTO contract_events
               (network, contract, event_name, intent_id, block_number, block_hash, tx_hash, tx_index, log_index, status, timestamp, params, indexed_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT (network, tx_hash, log_index) DO NOTHING`,
            [
              'sepolia',
              logEntry.address,
              eventName,
              'intentId' in decoded ? decoded.intentId : null,
              Number.parseInt(logEntry.blockNumber, 16),
              null,
              logEntry.transactionHash,
              Number.parseInt(logEntry.transactionIndex, 16),
              Number.parseInt(logEntry.logIndex, 16),
              status,
              ts,
              JSON.stringify(decoded),
              Date.now(),
            ],
          );
          processed += inserted;
        }

        await saveCheckpoint(tx, 'sepolia-indexer', { ...cp, lastScanned: to } satisfies SepoliaCheckpoint, 0);
      });
      cp.lastScanned = to;
    }

    // Persist processed accounting for this tick.
    await saveCheckpoint(this.db, 'sepolia-indexer', cp, processed);
    return processed;
  }
}
