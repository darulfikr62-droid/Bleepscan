/**
 * Minimal Ethereum JSON-RPC client (Sepolia) — read-only methods only.
 * Works against a live Sepolia endpoint and against the simulator's eth
 * surface, so fixture mode exercises the identical ingest path.
 */
import { keccak_256 } from '@noble/hashes/sha3';
import { config } from '../config.js';

export interface Log {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string; // hex
  transactionHash: string;
  transactionIndex: string;
  logIndex: string;
  removed?: boolean;
}

export interface TxReceipt {
  transactionHash: string;
  blockNumber: string;
  blockHash: string;
  status?: string; // '0x1' success, '0x0' revert (post-EIP-658)
  contractAddress?: string | null;
  gasUsed?: string;
  logs: Log[];
}

/** topic0 for BleepFulfill.IntentFulfilled(bytes32,address,uint256,uint256,uint256) */
export const INTENT_FULFILLED_TOPIC = '0x' + Buffer.from(keccak_256(Buffer.from('IntentFulfilled(bytes32,address,uint256,uint256,uint256)'))).toString('hex');
/** topic0 for BleepFulfill.EmergencyWithdraw(address,uint256) */
export const EMERGENCY_WITHDRAW_TOPIC = '0x' + Buffer.from(keccak_256(Buffer.from('EmergencyWithdraw(address,uint256)'))).toString('hex');

export class EthClient {
  private id = 0;

  constructor(
    private readonly url: string = config.sepolia.url,
    private readonly timeoutMs: number = config.sepolia.timeoutMs,
  ) {}

  get endpoint(): string {
    return this.url;
  }

  async rpc<T>(method: string, params: unknown[] = []): Promise<T> {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`eth rpc ${method}: HTTP ${res.status}`);
    const body = (await res.json()) as { result?: T; error?: { message: string } };
    if (body.error) throw new Error(`eth rpc ${method}: ${body.error.message}`);
    return body.result as T;
  }

  chainId(): Promise<string> {
    return this.rpc<string>('eth_chainId');
  }

  blockNumber(): Promise<string> {
    return this.rpc<string>('eth_blockNumber');
  }

  getLogs(filter: { fromBlock: string; toBlock: string; address?: string; topics?: (string | string[] | null)[] }): Promise<Log[]> {
    return this.rpc<Log[]>('eth_getLogs', [filter]);
  }

  getTransactionReceipt(hash: string): Promise<TxReceipt | null> {
    return this.rpc<TxReceipt | null>('eth_getTransactionReceipt', [hash]);
  }

  getBlockByNumber(number: string | number, fullTx = false): Promise<{ number: string; timestamp: string; hash: string } | null> {
    const n = typeof number === 'number' ? '0x' + number.toString(16) : number;
    return this.rpc('eth_getBlockByNumber', [n, fullTx]);
  }
}

export const ethClient = new EthClient();

// ── Log decoding helpers ──────────────────────────────────────────────────────

function strip0x(s: string): string {
  return s.startsWith('0x') ? s.slice(2) : s;
}

export function decodeIntentFulfilled(log: Log): {
  intentId: string;
  recipient: string;
  amount: string;
  deadline: number;
  timestamp: number;
} | null {
  if (log.topics[0]?.toLowerCase() !== INTENT_FULFILLED_TOPIC.toLowerCase()) return null;
  const intentId = strip0x(log.topics[1] ?? '');
  const recipient = '0x' + strip0x(log.topics[2] ?? '').slice(24);
  const data = strip0x(log.data ?? '');
  const word = (i: number) => data.slice(i * 64, i * 64 + 64);
  const toDec = (hex: string): string => {
    if (!hex) return '0';
    const v = BigInt('0x' + hex);
    return v.toString(10);
  };
  return {
    intentId,
    recipient,
    amount: toDec(word(0)),
    deadline: Number(toDec(word(1))),
    timestamp: Number(toDec(word(2))),
  };
}

export function decodeEmergencyWithdraw(log: Log): { owner: string; amount: string } | null {
  if (log.topics[0]?.toLowerCase() !== EMERGENCY_WITHDRAW_TOPIC.toLowerCase()) return null;
  const owner = '0x' + strip0x(log.topics[1] ?? '').slice(24);
  const data = strip0x(log.data ?? '');
  const amount = data ? BigInt('0x' + data.slice(0, 64)).toString(10) : '0';
  return { owner, amount };
}

/** Encode an IntentFulfilled log (used by the simulator + fixture feed). */
export function encodeIntentFulfilled(params: {
  intentId: string;
  recipient: string;
  amount: string;
  deadline: number;
  timestamp: number;
}): { topics: string[]; data: string } {
  const pad = (hex: string, len = 64) => strip0x(hex).toLowerCase().padStart(len, '0');
  const word = (n: bigint | number | string) => pad(BigInt(n).toString(16));
  return {
    topics: [INTENT_FULFILLED_TOPIC, '0x' + pad(params.intentId), '0x' + pad('0x' + strip0x(params.recipient))],
    data: '0x' + word(params.amount) + word(params.deadline) + word(params.timestamp),
  };
}
