/**
 * HTTP client for the audited `bleep-rpc` REST surface (docs/RPC_AUDIT.md).
 * Read-mostly by construction: the client exposes no tx-submission, validator
 * admin, or auth routes, so BLEEPSCAN can never proxy value-moving writes.
 * The single exception is the node's free testnet faucet (POST /faucet), a
 * dispensing endpoint with no funds authorization — see `faucet()`.
 */
import { config } from '../config.js';

export interface BlockSummary {
  height: number;
  hash: string;
  previous_hash: string;
  tx_count: number;
  epoch: number;
  timestamp: number;
  proposer: string | null;
  merkle_root: string | null;
  consensus_mode: string;
  protocol_version: number;
  shard_id: number;
}

export interface Tx {
  hash: string;
  block_height: number;
  chain_id: string;
  sender: string;
  receiver: string;
  amount: string;
  timestamp: number;
  nonce: number;
}

export interface Receipt {
  transaction_hash: string;
  status: string;
  execution_status: string;
  block_height: number;
  block_hash: string;
  transaction_index: number;
  confirmations: number;
  state_root: string;
  transaction: Tx;
}

export interface AddressInfo {
  address: string;
  balance: string;
  nonce: number;
  block_height: number;
}

export interface ValidatorInfo {
  id: string;
  stake: string;
  status: string;
  reputation: number;
  joined_epoch: number;
  total_slashed: string;
  can_participate: boolean;
}

export interface Health {
  status: 'ok' | 'degraded' | string;
  height: number;
  peers: number;
  tip_hash: string | null;
  tip_age_secs: number | null;
  blocks_per_min_5m: number;
  chain_id: string;
  uptime_secs: number;
  version: string;
  chain_lag_blocks?: number;
  chain_stalled_seconds?: number;
  degraded_reason?: string | null;
}

export interface Supply {
  circulating_supply: string;
  total_minted: string;
  total_burned: string;
  last_epoch: number;
  current_base_fee: string;
}

export type ConnectLifecycle =
  | 'Created'
  | 'EscrowLocked'
  | 'AuctionOpen'
  | 'BidAccepted'
  | 'ExecutionStarted'
  | 'ExecutionCompleted'
  | 'ZKProofPending'
  | 'ZKProofVerified'
  | 'Settled'
  | 'Failed'
  | 'Expired'
  | 'Refunded';

export interface IntentStatus {
  intent_id: string;
  status: ConnectLifecycle;
  detail: Record<string, unknown>;
}

/** Raw upstream result for status-passthrough calls (faucet). */
export interface UpstreamResult {
  status: number;
  body: unknown;
}

export interface PendingIntent {
  intent_id: string;
  source_chain: string;
  dest_chain: string;
  source_amount: string;
  min_dest_amount: string;
  sender_address: string;
  recipient_address: string;
  max_solver_reward_bps: number;
  expires_at: number;
  created_at: number;
  nonce: number;
}

export class BleepRpcError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly url: string,
  ) {
    super(message);
    this.name = 'BleepRpcError';
  }
}

export class BleepClient {
  constructor(
    private readonly baseUrl: string = config.bleep.url,
    private readonly timeoutMs: number = config.bleep.timeoutMs,
  ) {}

  get url(): string {
    return this.baseUrl;
  }

  private async get<T>(path: string): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { accept: 'application/json' },
    });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON error body */
    }
    if (!res.ok) {
      const msg =
        body && typeof body === 'object' && 'error' in body
          ? String((body as { error: unknown }).error)
          : `HTTP ${res.status}`;
      throw new BleepRpcError(msg, res.status, url);
    }
    return body as T;
  }

  health(): Promise<Health> {
    return this.get<Health>('/rpc/health');
  }

  /** Newest-first block page; `before` is an exclusive upper bound (audited). */
  blocks(limit = 20, before?: number): Promise<{ blocks: BlockSummary[]; latest_height: number }> {
    const q = new URLSearchParams({ limit: String(limit) });
    if (before !== undefined) q.set('before', String(before));
    return this.get<{ blocks: BlockSummary[]; latest_height: number }>(`/rpc/explorer/blocks?${q}`);
  }

  block(heightOrHash: string | number): Promise<{ block: BlockSummary; transactions: Tx[] }> {
    return this.get<{ block: BlockSummary; transactions: Tx[] }>(
      `/rpc/explorer/block/${encodeURIComponent(String(heightOrHash))}`,
    );
  }

  transactions(limit = 25, address?: string): Promise<{ transactions: Tx[] }> {
    const q = new URLSearchParams({ limit: String(limit) });
    if (address) q.set('address', address);
    return this.get<{ transactions: Tx[] }>(`/rpc/explorer/transactions?${q}`);
  }

  transaction(hash: string): Promise<Tx> {
    return this.get<Tx>(`/rpc/explorer/transaction/${encodeURIComponent(hash)}`);
  }

  receipt(hash: string): Promise<Receipt> {
    return this.get<Receipt>(`/rpc/tx/receipt/${encodeURIComponent(hash)}`);
  }

  address(address: string): Promise<AddressInfo> {
    return this.get<AddressInfo>(`/rpc/explorer/address/${encodeURIComponent(address)}`);
  }

  validators(): Promise<{ validators: ValidatorInfo[]; count: number; total_stake: string }> {
    return this.get('/rpc/explorer/validators');
  }

  supply(): Promise<Supply> {
    return this.get<Supply>('/rpc/economics/supply');
  }

  pendingIntents(): Promise<{ intents: PendingIntent[]; count: number }> {
    return this.get('/rpc/connect/intents/pending');
  }

  intentStatus(intentId: string): Promise<IntentStatus> {
    return this.get<IntentStatus>(`/rpc/connect/intent/${encodeURIComponent(intentId)}`);
  }

  /**
   * POST /faucet/{address} — the ONE write this client allows: the node's
   * free testnet faucet (10 BLEEP per address per cooldown window; no auth,
   * no consensus impact). Tx submission (/rpc/tx) and admin routes remain
   * unreachable by construction. Returns the raw status + body so callers can
   * pass node status codes (200/400/429/503) through unchanged.
   */
  faucet(address: string, forwardedFor?: string): Promise<UpstreamResult> {
    return this.call('POST', `/faucet/${encodeURIComponent(address)}`, forwardedFor);
  }

  /** GET /faucet/status — faucet treasury balance, drip amount, cooldown. */
  faucetStatus(): Promise<UpstreamResult> {
    return this.call('GET', '/faucet/status');
  }

  /** Status-passthrough request (never throws on 4xx/5xx — returns them). */
  private async call(method: string, path: string, forwardedFor?: string): Promise<UpstreamResult> {
    const url = `${this.baseUrl}${path}`;
    try {
      const res = await fetch(url, {
        method,
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: {
          accept: 'application/json',
          ...(forwardedFor ? { 'x-forwarded-for': forwardedFor } : {}),
        },
      });
      const text = await res.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        /* non-JSON error body */
      }
      return { status: res.status, body };
    } catch (err) {
      return {
        status: 503,
        body: { error: `BLEEP RPC unreachable: ${err instanceof Error ? err.message : 'fetch failed'}` },
      };
    }
  }
}

export const bleepClient = new BleepClient();
