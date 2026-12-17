/**
 * Local devnet simulator: emulates a BLEEP node's `bleep-rpc` REST surface
 * (exact audited shapes) plus a small Sepolia JSON-RPC surface driven by the
 * BleepFulfill contract model. It runs autonomously — producing blocks,
 * transactions and interchain intents continuously — so the whole BLEEPSCAN
 * stack can be exercised end-to-end without external infrastructure.
 *
 * When BLEEP_RPC_URL / SEPOLIA_RPC_URL point at real networks this code is
 * not used; the indexers talk to the real nodes through the same clients.
 */
import { createHash, randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { encodeIntentFulfilled, EMERGENCY_WITHDRAW_TOPIC, INTENT_FULFILLED_TOPIC } from '../clients/eth.js';

const MICRO = 10n ** 8n; // 1 BLEEP = 1e8 microBLEEP

function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

function randHex(bytes: number): string {
  return randomBytes(bytes).toString('hex');
}

function randInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function makeBleepAddress(): string {
  return 'BLEEP1' + randHex(20);
}

/** Accept signature as byte array, hex (0x-optional) or base64 — like TxReq. */
function normalizeSignature(sig: unknown): string | null {
  if (Array.isArray(sig) && sig.every((n) => typeof n === 'number' && n >= 0 && n <= 255)) {
    return sig.length ? '0x' + Buffer.from(sig as number[]).toString('hex') : null;
  }
  if (typeof sig === 'string' && sig.length > 0) {
    const bare = sig.startsWith('0x') ? sig.slice(2) : sig;
    if (/^[0-9a-fA-F]+$/.test(bare) && bare.length % 2 === 0) return '0x' + bare.toLowerCase();
    try {
      const b64 = Buffer.from(sig, 'base64');
      return b64.length ? '0x' + b64.toString('hex') : null;
    } catch {
      return null;
    }
  }
  return null;
}

export interface SimTx {
  hash: string;
  version: number;
  chain_id: string;
  sender: string;
  receiver: string;
  amount: string;
  fee: number;
  timestamp: number;
  nonce: number;
  signature: string;
}

export interface SimBlock {
  height: number;
  hash: string;
  previous_hash: string;
  tx_count: number;
  epoch: number;
  timestamp: number;
  proposer: string;
  merkle_root: string;
  consensus_mode: string;
  protocol_version: number;
  shard_id: number;
  transactions: SimTx[];
}

type IntentStage =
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

const TERMINAL: Set<IntentStage> = new Set(['Settled', 'Failed', 'Expired', 'Refunded']);

export interface SimIntent {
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
  stage: IntentStage;
  detail: Record<string, unknown>;
  /** Decided when ExecutionStarted resolves: what happens on Sepolia. */
  dest_plan: 'success' | 'revert' | 'delayed-success';
  dest_tx: string | null;
  dest_outcome: 'none' | 'pending' | 'success' | 'revert';
  fail_reason: string | null;
}

interface SepoliaLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  transactionHash: string;
  transactionIndex: string;
  logIndex: string;
}

interface SepoliaReceipt {
  transactionHash: string;
  blockNumber: string;
  blockHash: string;
  status: string;
  gasUsed: string;
  logs: SepoliaLog[];
}

interface SepoliaBlock {
  number: number;
  hash: string;
  timestamp: number;
}

const TERMINAL_STAGES: IntentStage[] = ['Settled', 'Failed', 'Expired', 'Refunded'];

export class SimChain {
  readonly startedAt = Date.now();
  private tickCount = 0;

  private blocks: SimBlock[] = [];
  private txByHash = new Map<string, { tx: SimTx; height: number; index: number }>();
  private balances = new Map<string, bigint>();
  private nonces = new Map<string, number>();

  private validators: { id: string; stake: bigint; joined: number; reputation: number; slashed: bigint }[] = [];
  private intents = new Map<string, SimIntent>();
  private nextIntentAtTick = randInt(8, 15);

  /** Mempool for transactions submitted via POST /rpc/tx (mirrors the node pool). */
  private submitted: SimTx[] = [];
  private static readonly MEMPOOL_MAX = 1000;

  // Sepolia side
  private sepoliaBlocks: SepoliaBlock[] = [];
  private sepoliaLogs: SepoliaLog[] = [];
  private sepoliaReceipts = new Map<string, SepoliaReceipt>();
  private sepoliaPending = new Map<string, { includeAt: number; status: '0x1' | '0x0'; intent: SimIntent }>();

  private readonly contractAddress: string;
  private readonly accounts: string[];
  private readonly faucet = makeBleepAddress();

  constructor() {
    this.contractAddress = '0x' + randHex(20);
    // Deterministic-ish cast of characters for a lively chain.
    this.accounts = [this.faucet, ...Array.from({ length: 10 }, () => makeBleepAddress())];
    for (const a of this.accounts) {
      this.balances.set(a, a === this.faucet ? 10_000_000n * MICRO : 50_000n * MICRO);
      this.nonces.set(a, 0);
    }
    for (let i = 0; i < 5; i++) {
      this.validators.push({
        id: makeBleepAddress(),
        stake: BigInt(randInt(20_000, 90_000)) * MICRO,
        joined: randInt(0, 40),
        reputation: randInt(80, 100),
        slashed: 0n,
      });
    }
    this.genesis();
    this.sepoliaBlocks.push({ number: 0, hash: '0x' + randHex(32), timestamp: Math.floor(Date.now() / 1000) });
  }

  // ── block production ────────────────────────────────────────────────────────

  private genesis(): void {
    const ts = Math.floor(Date.now() / 1000);
    const block: SimBlock = {
      height: 0,
      hash: sha256Hex('genesis|' + ts),
      previous_hash: '0'.repeat(64),
      tx_count: 0,
      epoch: 0,
      timestamp: ts,
      proposer: this.validators[0].id,
      merkle_root: sha256Hex(''),
      consensus_mode: 'PoS',
      protocol_version: 6,
      shard_id: 0,
      transactions: [],
    };
    this.blocks.push(block);
  }

  /** Advance one consensus slot: new block, intent lifecycle, Sepolia block. */
  tick(): void {
    this.tickCount++;
    const ts = Math.max((this.blocks[this.blocks.length - 1]?.timestamp ?? 0) + 0, Math.floor(Date.now() / 1000));
    const txs = [...this.drainSubmitted(ts), ...this.generateTransactions(ts)];
    const height = this.blocks[this.blocks.length - 1].height + 1;
    const merkle = sha256Hex(txs.map((t) => t.hash).join('|') || 'empty');
    const prev = this.blocks[this.blocks.length - 1];
    const proposer = this.validators[height % this.validators.length];
    const block: SimBlock = {
      height,
      hash: sha256Hex(`${height}|${prev.hash}|${merkle}|${ts}`),
      previous_hash: prev.hash,
      tx_count: txs.length,
      epoch: Math.floor(height / 1000),
      timestamp: ts,
      proposer: proposer.id,
      merkle_root: merkle,
      consensus_mode: 'PoS',
      protocol_version: 6,
      shard_id: 0,
      transactions: txs,
    };
    txs.forEach((tx, i) => this.txByHash.set(tx.hash, { tx, height, index: i }));
    this.blocks.push(block);

    this.advanceIntents(ts);
    this.advanceSepolia();
  }

  // ── transaction admission (POST /rpc/tx — mirrors bleep-rpc TxResp) ─────────

  /**
   * Admit a client-submitted transaction into the pool. Validation mirrors the
   * real node's admission rules (chain id, addresses, replay window, nonce,
   * balance). Signature *cryptographic* verification happens on the real node
   * (SPHINCS+); the sim checks presence/shape only and exercises the same
   * request/response contract: 202 {tx_id, status:"accepted_durable"}.
   */
  submitTx(req: unknown): { tx_id: string; status: string; http: number } {
    const fail = (status: string, http: number, tx_id = '') => ({ tx_id, status, http });
    if (!req || typeof req !== 'object') return fail('transaction validation failed', 422);

    const r = req as Record<string, unknown>;
    const chainId = String(r.chain_id ?? '');
    const sender = String(r.sender ?? '');
    const receiver = String(r.receiver ?? '');
    const version = Number(r.version ?? 2);

    const addrOk = (a: string) => /^BLEEP1[0-9a-fA-F]{40}$/.test(a);
    let amount: bigint;
    let fee: bigint;
    let nonce: number;
    let timestamp: number;
    try {
      amount = BigInt(String(r.amount));
      fee = r.fee !== undefined && r.fee !== '' ? BigInt(String(r.fee)) : 1000n;
      nonce = Number(r.nonce);
      timestamp = Number(r.timestamp);
    } catch {
      return fail('transaction validation failed', 422);
    }

    const signature = normalizeSignature(r.signature);
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(nonce) || nonce < 0 || !Number.isInteger(nonce)) {
      return fail('transaction validation failed', 422);
    }
    if (!Number.isFinite(timestamp) || Math.abs(timestamp - now) > 300) {
      return fail('timestamp_outside_configured_replay_window', 400);
    }
    if (
      chainId !== config.network.chainId ||
      !addrOk(sender) ||
      !addrOk(receiver) ||
      amount <= 0n ||
      fee < 0n ||
      !signature
    ) {
      return fail('transaction validation failed', 422);
    }
    if (this.submitted.length >= SimChain.MEMPOOL_MAX) {
      return fail('mempool saturated', 429);
    }

    // Replay protection: nonce must equal committed nonce + already-pooled count.
    const pooledFromSender = this.submitted.filter((t) => t.sender === sender).length;
    const expectedNonce = (this.nonces.get(sender) ?? 0) + pooledFromSender;
    if (nonce !== expectedNonce) return fail('transaction validation failed', 422);

    // Spendable = committed balance − effects of already-pooled txs.
    let available = this.balances.get(sender) ?? 0n;
    for (const t of this.submitted) {
      if (t.sender === sender) available -= BigInt(t.amount) + BigInt(t.fee);
      if (t.receiver === sender) available += BigInt(t.amount);
    }
    if (available < amount + fee) return fail('transaction validation failed', 422);

    const tx: SimTx = {
      hash: sha256Hex(`tx|${version}|${chainId}|${sender}|${receiver}|${amount}|${nonce}|${timestamp}|${randHex(8)}`),
      version,
      chain_id: chainId,
      sender,
      receiver,
      amount: amount.toString(10),
      fee: Number(fee),
      timestamp,
      nonce,
      signature,
    };
    this.submitted.push(tx);
    return { tx_id: tx.hash, status: 'accepted_durable', http: 202 };
  }

  /** Include pooled transactions in the block, applying state changes. */
  private drainSubmitted(ts: number): SimTx[] {
    if (this.submitted.length === 0) return [];
    const batch = this.submitted.splice(0, 8);
    for (const tx of batch) {
      const amount = BigInt(tx.amount);
      const fee = BigInt(tx.fee);
      this.balances.set(tx.sender, (this.balances.get(tx.sender) ?? 0n) - amount - fee);
      this.balances.set(tx.receiver, (this.balances.get(tx.receiver) ?? 0n) + amount);
      this.nonces.set(tx.sender, tx.nonce + 1);
      tx.timestamp = ts;
    }
    return batch;
  }

  // ── Faucet ──────────────────────────────────────────────────────────────────
  // Node parity with crates/bleep-rpc `faucet_drip` / `faucet_status`:
  //   • dispenses 10 BLEEP (FAUCET_DRIP_AMOUNT = 1_000_000_000 micro)
  //   • one drip per address AND per IP per FAUCET_COOLDOWN_SECS (default 86400)
  //   • FaucetDripResp / FaucetStatusResp / ErrResp shapes and status codes
  //     (200 / 400 / 429 with wait time / 503 depleted)
  // Deviation: the IP key honors x-forwarded-for when present so the explorer
  // proxy can preserve client identity; the real node keys only on the
  // transport peer and deliberately ignores forwarding headers.
  private faucetBalance = 100_000n * MICRO; // node initial treasury: 100,000 BLEEP
  private readonly faucetDrips = new Map<string, number>(); // address -> last drip (unix s)
  private readonly faucetIpDrips = new Map<string, number>(); // ip -> last drip (unix s)

  private faucetCooldownSecs(): number {
    const v = Number(process.env.FAUCET_COOLDOWN_SECS ?? '86400');
    return Number.isFinite(v) && v >= 0 ? Math.floor(v) : 86_400;
  }

  /** POST /faucet/{address} — node-contract drip. */
  dripFaucet(address: string, ip = 'unknown'): { http: number; body: Record<string, unknown> } {
    if (!/^BLEEP1[0-9a-fA-F]{40}$/.test(address)) {
      return { http: 400, body: { error: 'Invalid BLEEP address (expected BLEEP1 + 40 hex chars)' } };
    }
    const now = Math.floor(Date.now() / 1000);
    const cooldown = this.faucetCooldownSecs();
    for (const [k, t] of this.faucetDrips) if (now - t >= cooldown) this.faucetDrips.delete(k);
    for (const [k, t] of this.faucetIpDrips) if (now - t >= cooldown) this.faucetIpDrips.delete(k);

    const lastAddr = this.faucetDrips.get(address);
    if (lastAddr !== undefined) {
      const wait = cooldown - (now - lastAddr);
      return {
        http: 429,
        body: {
          error: `Address ${address} already dripped. Wait ${wait} s (${Math.floor(wait / 3600)} h ${Math.floor((wait % 3600) / 60)} m).`,
        },
      };
    }
    const lastIp = this.faucetIpDrips.get(ip);
    if (lastIp !== undefined) {
      const wait = cooldown - (now - lastIp);
      return { http: 429, body: { error: `IP ${ip} already dripped. Wait ${wait} s.` } };
    }
    const drip = 1_000_000_000n; // 10 BLEEP
    if (this.faucetBalance < drip) {
      return { http: 503, body: { error: 'Faucet balance depleted.' } };
    }

    this.faucetBalance -= drip;
    this.balances.set(address, (this.balances.get(address) ?? 0n) + drip);
    this.faucetDrips.set(address, now);
    this.faucetIpDrips.set(ip, now);
    return {
      http: 200,
      body: {
        address,
        amount_bleep: 10,
        amount_micro: Number(drip),
        cooldown_secs: cooldown,
        message: `10 test BLEEP sent to ${address}. Valid on bleep-testnet-1.`,
      },
    };
  }

  /** GET /faucet/status — node-contract treasury status. */
  faucetStatus(): Record<string, number> {
    const now = Math.floor(Date.now() / 1000);
    const cooldown = this.faucetCooldownSecs();
    let totalDrips = 0;
    for (const [, t] of this.faucetDrips) if (now - t < cooldown) totalDrips++;
    return {
      balance_bleep: Number(this.faucetBalance / MICRO),
      balance_micro: Number(this.faucetBalance),
      drip_amount_bleep: 10,
      cooldown_secs: cooldown,
      total_drips: totalDrips,
    };
  }

  private generateTransactions(ts: number): SimTx[] {
    const count = Math.random() < 0.25 ? 0 : randInt(1, 6);
    const txs: SimTx[] = [];
    const spendable = this.accounts.filter((a) => (this.balances.get(a) ?? 0n) > 1_000_000n);
    for (let i = 0; i < count && spendable.length >= 2; i++) {
      const sender = pick(spendable);
      let receiver = pick(this.accounts);
      if (receiver === sender) receiver = this.accounts[(this.accounts.indexOf(sender) + 1) % this.accounts.length];
      const amount = BigInt(randInt(1, 5_000_000));
      const fee = BigInt(randInt(10, 500));
      const bal = this.balances.get(sender) ?? 0n;
      if (bal < amount + fee) continue;
      const nonce = this.nonces.get(sender) ?? 0;
      this.nonces.set(sender, nonce + 1);
      this.balances.set(sender, bal - amount - fee);
      this.balances.set(receiver, (this.balances.get(receiver) ?? 0n) + amount);
      const tx: SimTx = {
        hash: sha256Hex(`tx|${sender}|${receiver}|${amount}|${nonce}|${ts}|${randHex(8)}`),
        version: 2,
        chain_id: config.network.chainId,
        sender,
        receiver,
        amount: amount.toString(10),
        fee: Number(fee),
        timestamp: ts,
        nonce,
        signature: '0x' + randHex(128),
      };
      txs.push(tx);
    }
    return txs;
  }

  // ── BLEEP Connect orchestrator (side A) ─────────────────────────────────────

  private advanceIntents(ts: number): void {
    // New intent?
    if (this.tickCount >= this.nextIntentAtTick) {
      this.createIntent(ts);
      this.nextIntentAtTick = this.tickCount + randInt(10, 22);
    }

    for (const intent of this.intents.values()) {
      if (TERMINAL.has(intent.stage)) continue;
      const detail = intent.detail;
      switch (intent.stage) {
        case 'Created':
          intent.stage = 'EscrowLocked';
          detail.escrow_tx = sha256Hex(`escrow|${intent.intent_id}`);
          detail.locked_at = ts;
          break;
        case 'EscrowLocked':
          intent.stage = 'AuctionOpen';
          detail.opened_at = ts;
          detail.bids_received = randInt(1, 4);
          break;
        case 'AuctionOpen':
          if (ts >= intent.expires_at) {
            intent.stage = 'Expired';
            detail.expired_at = ts;
            intent.fail_reason = 'intent expired before execution';
          } else if (Math.random() < 0.6) {
            intent.stage = 'BidAccepted';
            detail.executor = '0x' + randHex(20);
            detail.accepted_at = ts;
          } else {
            detail.bids_received = Number(detail.bids_received ?? 0) + 1;
          }
          break;
        case 'BidAccepted':
          intent.stage = 'ExecutionStarted';
          detail.started_at = ts;
          break;
        case 'ExecutionStarted': {
          // Decide the Sepolia outcome once.
          const roll = Math.random();
          intent.dest_plan = roll < 0.15 ? 'revert' : roll < 0.3 ? 'delayed-success' : 'success';
          if (intent.dest_plan === 'revert') {
            intent.stage = 'Failed';
            intent.fail_reason = 'destination execution reverted on Sepolia';
            detail.reason = intent.fail_reason;
            detail.failed_at = ts;
          } else {
            intent.stage = 'ExecutionCompleted';
            intent.dest_tx = '0x' + randHex(32);
            detail.dest_tx = intent.dest_tx;
            detail.completed_at = ts;
            const delay = intent.dest_plan === 'delayed-success' ? randInt(15, 25) : randInt(2, 5);
            this.sepoliaPending.set(intent.dest_tx, {
              includeAt: this.sepoliaBlocks[this.sepoliaBlocks.length - 1].number + delay,
              status: '0x1',
              intent,
            });
            intent.dest_outcome = 'pending';
          }
          break;
        }
        case 'ExecutionCompleted':
          // Waiting for the Sepolia side; handled below after receipt lands.
          break;
        case 'ZKProofPending':
          if (Math.random() < 0.7) {
            intent.stage = 'ZKProofVerified';
            detail.verified_at = ts;
          }
          break;
        case 'ZKProofVerified':
          intent.stage = 'Settled';
          detail.settlement_tx = sha256Hex(`settle|${intent.intent_id}`);
          detail.settled_at = ts;
          break;
      }
    }
  }

  private createIntent(ts: number): void {
    const intentId = randHex(32);
    const sourceAmount = (BigInt(randInt(1, 500)) * 10n ** 6n).toString(10); // 0.01–5 BLEEP
    const intent: SimIntent = {
      intent_id: intentId,
      source_chain: 'bleep',
      dest_chain: 'ethereum',
      source_amount: sourceAmount,
      min_dest_amount: sourceAmount,
      sender_address: pick(this.accounts),
      recipient_address: '0x' + randHex(20),
      max_solver_reward_bps: randInt(5, 50),
      expires_at: ts + randInt(60, 300),
      created_at: ts,
      nonce: randInt(1, 10_000),
      stage: 'Created',
      detail: { created_at: ts },
      dest_plan: 'success',
      dest_tx: null,
      dest_outcome: 'none',
      fail_reason: null,
    };
    this.intents.set(intentId, intent);
  }

  /** Source-side continuation once the Sepolia receipt is known. */
  private onDestResolved(intent: SimIntent, ok: boolean, ts: number): void {
    intent.dest_outcome = ok ? 'success' : 'revert';
    if (intent.stage !== 'ExecutionCompleted') return;
    if (ok) {
      intent.stage = 'ZKProofPending';
      intent.detail.proof_submitted_at = ts;
    } else {
      intent.stage = 'Failed';
      intent.fail_reason = 'destination execution reverted on Sepolia';
      intent.detail.reason = intent.fail_reason;
      intent.detail.failed_at = ts;
    }
  }

  // ── Sepolia side (side B) ───────────────────────────────────────────────────

  private advanceSepolia(): void {
    const prev = this.sepoliaBlocks[this.sepoliaBlocks.length - 1];
    const block: SepoliaBlock = {
      number: prev.number + 1,
      hash: '0x' + randHex(32),
      timestamp: prev.timestamp + 1,
    };
    this.sepoliaBlocks.push(block);

    // Land due relay transactions.
    for (const [txHash, pending] of [...this.sepoliaPending]) {
      if (block.number < pending.includeAt) continue;
      this.sepoliaPending.delete(txHash);
      const intent = pending.intent;
      const ok = pending.status === '0x1';
      const receipt: SepoliaReceipt = {
        transactionHash: txHash,
        blockNumber: '0x' + block.number.toString(16),
        blockHash: block.hash,
        status: pending.status,
        gasUsed: '0x' + (21_000 + randInt(1000, 30_000)).toString(16),
        logs: [],
      };
      if (ok && intent.dest_tx === txHash) {
        // fulfillIntent succeeded → IntentFulfilled event (BleepFulfill.sol).
        const enc = encodeIntentFulfilled({
          intentId: intent.intent_id,
          recipient: intent.recipient_address,
          amount: intent.source_amount,
          deadline: intent.expires_at,
          timestamp: block.timestamp,
        });
        const log: SepoliaLog = {
          address: this.contractAddress,
          topics: enc.topics,
          data: enc.data,
          blockNumber: '0x' + block.number.toString(16),
          transactionHash: txHash,
          transactionIndex: '0x0',
          logIndex: '0x0',
        };
        receipt.logs.push(log);
        this.sepoliaLogs.push(log);
      }
      this.sepoliaReceipts.set(txHash, receipt);
      this.onDestResolved(intent, ok, block.timestamp);
    }
  }

  // ── REST handlers (bleep-rpc shapes) ────────────────────────────────────────

  health(): Record<string, unknown> {
    const tip = this.blocks[this.blocks.length - 1];
    const now = Math.floor(Date.now() / 1000);
    const recent = this.blocks.filter((b) => b.timestamp >= now - 300).length;
    return {
      status: 'ok',
      height: tip.height,
      peers: randInt(8, 16),
      tip_hash: tip.hash,
      tip_age_secs: now - tip.timestamp,
      blocks_per_min_5m: Number((recent / 5).toFixed(2)),
      proposer_for_next_height: this.validators[(tip.height + 1) % this.validators.length].id,
      peer_count_live: randInt(8, 16),
      pool_pending_count: randInt(0, 12),
      pool_pending_bytes: randInt(0, 4096),
      chain_lag_blocks: 0,
      highest_known_height: tip.height,
      consensus_view: tip.height,
      verify_queue_depth: 0,
      chain_stalled_seconds: 0,
      last_tx_admitted_secs: randInt(0, 30),
      degraded_reason: null,
      last_error: null,
      uptime_secs: Math.floor((Date.now() - this.startedAt) / 1000),
      version: '1.0.0-sim',
      chain_id: config.network.chainId,
    };
  }

  listBlocks(limit: number, before?: number): { blocks: SimBlock[]; latest_height: number } {
    let arr = this.blocks;
    if (before !== undefined) arr = arr.filter((b) => b.height < before);
    const blocks = [...arr].reverse().slice(0, limit);
    return { blocks, latest_height: this.blocks[this.blocks.length - 1].height };
  }

  getBlock(id: string): { block: SimBlock; transactions: SimTx[] } | null {
    const numeric = Number(id);
    const block = Number.isInteger(numeric) && String(numeric) === id
      ? this.blocks[numeric] ?? null
      : this.blocks.find((b) => b.hash === id) ?? null;
    if (!block) return null;
    return { block, transactions: block.transactions };
  }

  listTransactions(limit: number, address?: string): SimTx[] {
    const out: SimTx[] = [];
    outer: for (let i = this.blocks.length - 1; i >= 0; i--) {
      for (const tx of [...this.blocks[i].transactions].reverse()) {
        if (address && tx.sender !== address && tx.receiver !== address) continue;
        out.push(tx);
        if (out.length >= limit) break outer;
      }
    }
    return out;
  }

  getTransaction(hash: string): SimTx | null {
    return this.txByHash.get(hash)?.tx ?? null;
  }

  getReceipt(hash: string): Record<string, unknown> | null {
    const entry = this.txByHash.get(hash);
    if (!entry) return null;
    const latest = this.blocks[this.blocks.length - 1].height;
    return {
      transaction_hash: hash,
      status: 'finalized',
      execution_status: 'success',
      block_height: entry.height,
      block_hash: this.blocks[entry.height].hash,
      transaction_index: entry.index,
      confirmations: latest - entry.height + 1,
      state_root: sha256Hex(`state|${entry.height}`),
      transaction: entry.tx,
    };
  }

  getAddress(address: string): Record<string, unknown> {
    let firstSeen = 0;
    let txCount = 0;
    for (const b of this.blocks) {
      for (const tx of b.transactions) {
        if (tx.sender === address || tx.receiver === address) {
          if (txCount === 0) firstSeen = b.height;
          txCount++;
        }
      }
    }
    return {
      address,
      balance: (this.balances.get(address) ?? 0n).toString(10),
      nonce: this.nonces.get(address) ?? 0,
      block_height: this.blocks[this.blocks.length - 1].height,
      first_seen_height: firstSeen,
      tx_count: txCount,
    };
  }

  getValidators(): Record<string, unknown> {
    const validators = this.validators.map((v) => ({
      id: v.id,
      stake: v.stake.toString(10),
      status: 'Active',
      reputation: v.reputation,
      joined_epoch: v.joined,
      total_slashed: v.slashed.toString(10),
      can_participate: true,
    }));
    const total = this.validators.reduce((s, v) => s + v.stake, 0n);
    return { validators, count: validators.length, total_stake: total.toString(10) };
  }

  getSupply(): Record<string, unknown> {
    const minted = 25_000_000n * MICRO;
    const burned = 1_250_000n * MICRO;
    return {
      circulating_supply: (minted - burned).toString(10),
      total_minted: minted.toString(10),
      total_burned: burned.toString(10),
      last_epoch: Math.floor(this.blocks[this.blocks.length - 1].height / 1000),
      current_base_fee: '1000',
    };
  }

  pendingIntents(): SimIntent[] {
    return [...this.intents.values()].filter((i) => !TERMINAL_STAGES.includes(i.stage) && i.stage !== 'Settled');
  }

  getIntent(id: string): SimIntent | null {
    return this.intents.get(id) ?? null;
  }

  allIntents(): SimIntent[] {
    return [...this.intents.values()];
  }

  getContractAddress(): string {
    return this.contractAddress;
  }

  // ── eth JSON-RPC handlers (Sepolia surface) ─────────────────────────────────

  ethChainId(): string {
    return '0x' + config.sepolia.chainId.toString(16);
  }

  ethBlockNumber(): string {
    return '0x' + this.sepoliaBlocks[this.sepoliaBlocks.length - 1].number.toString(16);
  }

  ethGetBlockByNumber(n: string): Record<string, unknown> | null {
    const num = Number.parseInt(n, 16);
    const block = this.sepoliaBlocks[num];
    if (!block) return null;
    return {
      number: '0x' + block.number.toString(16),
      hash: block.hash,
      timestamp: '0x' + block.timestamp.toString(16),
    };
  }

  ethGetLogs(filter: {
    fromBlock?: string;
    toBlock?: string;
    address?: string;
    topics?: (string | string[] | null)[];
  }): SepoliaLog[] {
    const from = filter.fromBlock ? Number.parseInt(filter.fromBlock, 16) : 0;
    const to = filter.toBlock ? Number.parseInt(filter.toBlock, 16) : Number.MAX_SAFE_INTEGER;
    return this.sepoliaLogs.filter((log) => {
      const bn = Number.parseInt(log.blockNumber, 16);
      if (bn < from || bn > to) return false;
      if (filter.address && log.address.toLowerCase() !== filter.address.toLowerCase()) return false;
      if (filter.topics) {
        for (let i = 0; i < filter.topics.length; i++) {
          const want = filter.topics[i];
          if (want === null || want === undefined) continue;
          const got = log.topics[i];
          const wantList = Array.isArray(want) ? want : [want];
          if (!wantList.some((w) => w.toLowerCase() === got?.toLowerCase())) return false;
        }
      }
      return true;
    });
  }

  ethGetTransactionReceipt(hash: string): SepoliaReceipt | null {
    return this.sepoliaReceipts.get(hash) ?? null;
  }

  /** Test/ops helper: contract address the fixture feed writes to. */
  fixtureTopics(): { intent: string; emergency: string } {
    return { intent: INTENT_FULFILLED_TOPIC, emergency: EMERGENCY_WITHDRAW_TOPIC };
  }
}
