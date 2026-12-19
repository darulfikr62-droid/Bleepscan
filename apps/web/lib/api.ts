/**
 * Browser-side API client. All calls use same-origin relative URLs — the Next
 * server proxies /api/* to the Explorer API (never localhost from the browser).
 */

export interface BlockRow {
  height: number;
  hash: string;
  previous_hash: string | null;
  tx_count: number;
  epoch: number | null;
  timestamp: number;
  proposer: string | null;
  merkle_root: string | null;
  consensus_mode: string | null;
  protocol_version: number | null;
  shard_id: number | null;
}

export interface TxRow {
  hash: string;
  block_height: number;
  chain_id: string | null;
  sender: string;
  receiver: string;
  amount: string;
  timestamp: number;
  nonce: number | null;
  tx_index: number | null;
}

export interface ReceiptRow {
  transaction_hash: string;
  status: string | null;
  execution_status: string | null;
  block_height: number | null;
  block_hash: string | null;
  transaction_index: number | null;
  confirmations: number | null;
  state_root: string | null;
}

export interface ValidatorRow {
  id: string;
  stake: string;
  status: string;
  reputation: number;
  joined_epoch: number;
  total_slashed: string;
  can_participate: number;
}

export interface InterchainRow {
  intent_id: string;
  source_network: string;
  dest_network: string;
  direction: string | null;
  source_tx_hash: string | null;
  dest_tx_hash: string | null;
  source_block: number | null;
  dest_block: number | null;
  status: string;
  source_status: string | null;
  dest_status: string | null;
  sender: string | null;
  recipient: string | null;
  amount: string | null;
  min_dest_amount: string | null;
  created_at: number | null;
  updated_at: number;
  completed_at: number | null;
  failure_reason: string | null;
}

export interface NetworkInfo {
  name: string;
  chain_id: string;
  latest_indexed_height: number;
  upstream: { bleep: string; sepolia: string; sepolia_chain_id: number };
  token: { symbol: string; name: string; decimals: number; maxSupplyMicro: string };
  indexers: { name: string; last_success_at: number | null; last_error: string | null }[];
  tagline: string;
}

export interface Stats {
  latest_height: number;
  total_transactions: number;
  total_accounts: number;
  validator_count: number;
  transactions_last_hour: number;
  avg_block_time_ms: number | null;
  interchain_completed: number;
  interchain_total: number;
  snapshot: {
    circulating_supply: string | null;
    total_stake: string | null;
    blocks_per_min: number | null;
    source: string | null;
  } | null;
}

export interface FaucetStatus {
  balance_bleep: number;
  balance_micro: number;
  drip_amount_bleep: number;
  cooldown_secs: number;
  total_drips: number;
}

export interface FaucetDrip {
  address: string;
  amount_bleep: number;
  amount_micro: number;
  cooldown_secs: number;
  message: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, { ...init, headers: { accept: 'application/json' } });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    const msg =
      body && typeof body === 'object' && 'error' in body
        ? String((body as { error: { message?: string } }).error?.message ?? res.statusText)
        : `HTTP ${res.status}`;
    throw new ApiError(msg, res.status);
  }
  return body as T;
}

// ── formatters ────────────────────────────────────────────────────────────────

export function short(hash: string | null | undefined, size = 14): string {
  if (!hash) return '—';
  if (hash.length <= size * 2 + 1) return hash;
  return `${hash.slice(0, size)}…${hash.slice(-size)}`;
}

/** Format integer microBLEEP without converting large values to floating point. */
export function toBleep(micro: string | number | null | undefined): string {
  if (micro === null || micro === undefined || micro === '') return '—';
  const raw = String(micro);
  if (!/^-?\d+$/.test(raw)) return raw;
  const amount = BigInt(raw);
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const whole = (absolute / 100000000n).toLocaleString();
  const fraction = (absolute % 100000000n).toString().padStart(8, '0').replace(/0+$/, '');
  const decimal = new Intl.NumberFormat().formatToParts(1.1).find((part) => part.type === 'decimal')?.value ?? '.';
  return `${negative ? '-' : ''}${whole}${fraction ? decimal + fraction : ''}`;
}

export function fmtCooldown(secs: number): string {
  if (secs <= 0) return 'none';
  if (secs % 86400 === 0) return `${secs / 86400} d`;
  if (secs >= 3600) return `${Math.round((secs / 3600) * 10) / 10} h`;
  return `${Math.round(secs / 60)} min`;
}

export function timeAgo(unixSeconds: number | null | undefined): string {
  if (!unixSeconds) return '—';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSeconds);
  if (diff < 5) return 'just now';
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function fmtTime(unixSeconds: number | null | undefined): string {
  if (!unixSeconds) return '—';
  return new Date(unixSeconds * 1000).toLocaleString();
}

export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return n.toLocaleString();
}

export function statusClass(status: string): string {
  switch (status) {
    case 'completed':
      return 'ok';
    case 'failed':
      return 'bad';
    case 'expired':
      return 'warn';
    case 'relayed':
    case 'verified':
      return 'info';
    default:
      return 'muted';
  }
}
