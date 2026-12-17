# BLEEP-v1 Backend & RPC Audit (Phase 1)

**Audited repository:** `github.com/darulfikr62-droid/BLEEP-v1` (fork of BleepEcosystem/BLEEP-v1)
**Audited commit:** `0f42bd573af190fc47716d16f4fa86078c97140f`
**Auditor:** BLEEPScan development pass
**Date:** 2026-12-17
**Purpose:** Establish the real interfaces BLEEPScan must integrate with, before any BLEEPScan code was written (PRD §4, Phase 1).

---

## 1. Executive summary

BLEEP-v1 is a Rust workspace. The node's public data interface is **`bleep-rpc`** — a Warp-based **HTTP REST server** (not a JSON-RPC 2.0 server), default listen `0.0.0.0:8545`, routes under `/rpc/*`. The PRD's proposed `bleep_*` JSON-RPC method names do **not** exist in the implementation; per PRD §4 ("final interfaces must follow the existing BLEEP implementation"), BLEEPScan targets the actual REST surface documented below.

Key findings:

1. The node already ships an in-memory read-only explorer API (`/rpc/explorer/*`) with response shapes BLEEPScan consumes directly.
2. Block/transaction history is served from the node's **in-memory canonical chain** — it does not survive node restarts and is not paginated beyond the retained window. Durable, searchable history is therefore exactly the gap BLEEPScan's indexer fills (confirmed by `crates/bleep-rpc/README.md`).
3. BLEEP Connect interchain state is exposed per-intent at `/rpc/connect/intent/{id}` with a rich lifecycle (12 states) including `dest_tx` — this is side A of interchain correlation.
4. The Sepolia side of BLEEP Connect is `BleepFulfill.sol` (chain id 11155111) emitting `IntentFulfilled(intentId, recipient, amount, deadline, timestamp)` — side B of correlation.
5. No WebSocket is offered by the node; live updates in BLEEPSCAN are produced by the Explorer API (SSE) on top of indexer polls.
6. `POST /rpc/tx` requires bearer auth (`SubmitTransaction` permission via `/rpc/auth/login`); all explorer reads are unauthenticated. Validator admin/evidence endpoints exist and must never be proxied publicly by BLEEPSCAN (PRD §11).

## 2. PRD proposed RPC methods → actual BLEEP endpoints

| PRD §4.1 proposed | Actual implementation (audited) | Notes |
|---|---|---|
| `bleep_chainId` | `GET /rpc/health` → `chain_id` | health also returns `status` (ok/degraded), height, peers, tip hash/age |
| `bleep_getBlock` | `GET /rpc/explorer/block/{height-or-hash}` | accepts height (u64) or block hash |
| `bleep_getBlockByNumber` | `GET /rpc/explorer/block/{height}` | same route; `404 {error}` when absent |
| `bleep_getTransaction` | `GET /rpc/explorer/transaction/{hash}` | canonical-chain lookup, newest first scan |
| `bleep_getTransactionReceipt` | `GET /rpc/tx/receipt/{hash}` | finalized only; `404` for pending/unknown |
| `bleep_getBalance` | `GET /rpc/explorer/address/{address}` (also `GET /rpc/state/{address}`) | returns `balance` (microBLEEP decimal string), `nonce`, `block_height` |
| `bleep_getLatestBlock` | `GET /rpc/explorer/blocks?limit=1` | returns `{blocks, latest_height}` |
| `bleep_getValidators` | `GET /rpc/explorer/validators` (also `GET /rpc/validator/list`) | active registry: id, stake, status, reputation, joined_epoch, total_slashed, can_participate |
| `bleep_getNetworkStatus` | `GET /rpc/health` | rich operational status incl. `chain_lag_blocks`, `chain_stalled_seconds`, `degraded_reason` |

## 3. Endpoint inventory (bleep-rpc)

### 3.1 Explorer (read-only, unauthenticated) — consumed by BLEEPScan indexer

| Method | Path | Response shape (audited) |
|---|---|---|
| GET | `/rpc/explorer/blocks?limit=&before=` | `{blocks: BlockSummary[], latest_height}` — `limit` clamped 1..100, `before` exclusive upper bound, newest first |
| GET | `/rpc/explorer/block/{height-or-hash}` | `{block: BlockSummary, transactions: Tx[]}` |
| GET | `/rpc/explorer/transactions?limit=&address=` | `{transactions: Tx[]}` — address filter matches sender or receiver |
| GET | `/rpc/explorer/transaction/{hash}` | `Tx` |
| GET | `/rpc/explorer/address/{address}` | `{address, balance, nonce, block_height}` |
| GET | `/rpc/explorer/validators` | `{validators: Validator[], count, total_stake}` |

`BlockSummary` = `{height, hash, previous_hash, tx_count, epoch, timestamp, proposer, merkle_root, consensus_mode, protocol_version, shard_id}`
`Tx` = `{hash, block_height, chain_id, sender, receiver, amount, timestamp, nonce}`

### 3.2 Node / tx / receipts

| Method | Path | Notes |
|---|---|---|
| GET | `/rpc/health` | `status: ok|degraded`, height, peers, tip_hash, tip_age_secs, blocks_per_min_5m, chain_id, uptime_secs, version, … |
| GET | `/rpc/telemetry` | blocks_produced, transactions_processed, uptime_secs |
| GET | `/rpc/tx/status/{hash}` | pending / finalized / not-found |
| GET | `/rpc/tx/receipt/{hash}` | `{transaction_hash, status: "finalized", execution_status, block_height, block_hash, transaction_index, confirmations, state_root, transaction}` |
| GET | `/rpc/tx/history` | pending tx ids |
| POST | `/rpc/tx` | **authenticated** (`SubmitTransaction`); signed tx submission; 429 + `Retry-After` when pool full |
| GET | `/rpc/state/{address}` | balance & nonce |
| GET | `/rpc/proof/{address}` | sparse Merkle inclusion proof |

### 3.3 Validators / economics / oracle

| Method | Path | Notes |
|---|---|---|
| GET | `/rpc/validator/list`, `/rpc/validator/status/{id}` | status includes slashing history |
| POST | `/rpc/validator/stake`, `/rpc/validator/evidence` | **write paths — never proxied by BLEEPSCAN** |
| POST | `/rpc/validator/unstake` | 501 by design |
| GET | `/rpc/economics/supply` | `{circulating_supply, total_minted, total_burned, last_epoch, current_base_fee}` (decimal strings) |
| GET | `/rpc/economics/epoch/{epoch}`, `/rpc/economics/fee` | emission/burn stats, base fee |
| GET | `/rpc/oracle/price/{asset}` | aggregated price |

### 3.4 BLEEP Connect (side A of interchain)

| Method | Path | Notes |
|---|---|---|
| GET | `/rpc/connect/intents/pending` | `{intents: [{intent_id, source_chain, dest_chain, source_amount, min_dest_amount, sender_address, recipient_address, max_solver_reward_bps, expires_at, created_at, nonce}], count}` |
| GET | `/rpc/connect/intent/{id}` | `{intent_id, status, detail}` — status ∈ Created, EscrowLocked, AuctionOpen, BidAccepted, ExecutionStarted, ExecutionCompleted, ZKProofPending, ZKProofVerified, Settled, Failed, Expired, Refunded; `detail` carries `escrow_tx`, `dest_tx`, `settlement_tx`, `refund_tx`, timestamps, `reason` |
| GET | `/rpc/connect/intent/{id}/relay_tx` | builds Sepolia relay tx for ethereum-destined intents |
| POST | `/rpc/connect/intent` | **write path — not proxied** |

### 3.5 Other

- `POST /rpc/auth/login` — DApp session tokens (needed only for tx submission; BLEEPSCAN never holds keys, PRD §11).
- `GET /rpc/pat/*`, `POST /rpc/pat/mint` — PAT token ops (out of scope for v1 explorer).
- `GET /explorer` — the node's built-in single-page explorer UI (in-memory only). BLEEPSCAN does **not** depend on it.
- `GET /metrics`, `/rpc/metrics` — Prometheus text format.

## 4. Data model facts that shape BLEEPScan

- **Addresses:** `BLEEP1` + 40 hex chars (20 bytes), e.g. `BLEEP1deadbeef0000000000000000000000000000` (`hex_to_address` in `bleep-rpc`, `bleep-wallet-core`).
- **Hashes:** 64 hex chars, no `0x` prefix (both tx hash and block hash; `compute_hash` guarantees 64 chars).
- **Chain id:** default `BLEEP-PreTestnet-001` (`bleep-crypto::DEFAULT_CHAIN_ID`), overridable via `BLEEP_CHAIN_ID`.
- **Amounts:** integer **microBLEEP** serialized as decimal strings; UI divides by 1e8. Max supply 200,000,000 BLEEP (`bleep-economics::MAX_SUPPLY`).
- **Timestamps:** unix **seconds**.
- **Epochs / shards / protocol version** are first-class block fields — surfaced in the BLEEPScan block view.
- **Consensus:** proposer field is the validator's SPHINCS+ public key (hex prefix of `validator_signature`).

## 5. Sepolia side (BLEEP Connect contracts)

Source: `crates/bleep-interop/contracts/src/BleepFulfill.sol`

- Contract: `BleepSepoliaFulfill`, constructor enforces `block.chainid == 11155111`.
- Replay protection: `mapping(bytes32 => bool) fulfilled` keyed by **intent id** — the correlation key between the two networks.
- Events:
  - `IntentFulfilled(bytes32 indexed intentId, address indexed recipient, uint256 amount, uint256 deadline, uint256 timestamp)`
  - `EmergencyWithdraw(address indexed owner, uint256 amount)`
- `fulfillIntent(...)` is `onlyOwner` (relay/executor operated), reverts on: wrong chain, duplicate intent, amount below minimum, deadline passed, failed ETH transfer. A reverted fulfillment produces **no event** — the indexer must read receipts to distinguish "not yet relayed" from "failed relay".
- Deployed addresses/ABIs are to be supplied from the verified deployment (PRD §6.2); BLEEPScan keeps them in configuration (`BLEEP_CONNECT_CONTRACT`).

## 6. Gaps BLEEPScan must fill (why the explorer exists)

| Gap in BLEEP-v1 | BLEEPScan answer |
|---|---|
| Explorer history is in-memory, lost on node restart, not searchable across restarts | Durable indexer with persistent checkpoints (`indexer_state`), idempotent upserts, gap detection |
| No address transaction history beyond retained chain window | Indexed `transactions` + `accounts` tables with keyset pagination |
| No cross-network view of an interchain operation | Correlation engine joining `/rpc/connect/intent/{id}` (side A) with Sepolia `IntentFulfilled` receipts (side B) |
| No aggregated network statistics over time | `network_stats` snapshots + derived metrics (block time, tx throughput) |
| No WebSocket / live feed for third parties | Explorer API SSE stream (`/api/stream`) fed by indexer progress |
| Node offers no auth-free bulk query API | Explorer API with rate limiting, validation, pagination, docs |

## 7. Independence check (PRD §14)

- BLEEPScan consumes only **read-only** HTTP routes; it never links against consensus crates, never submits transactions, never touches validator keys or admin routes (`/rpc/validator/evidence`, `/rpc/auth/*`, `POST /rpc/*` are not proxied).
- Indexer and API run as separate OS processes from the node; their failure cannot affect block production.
- RPC availability does not depend on BLEEPScan (node runs standalone; BLEEPScan reconnects with backoff).

## 8. Audit conclusion

The existing BLEEP backend/RPC is sufficient as the data source for Phase 2–7. BLEEPScan is built against the audited shapes above with **zero duplication of node logic**: it observes the node over HTTP, indexes durably, correlates across chains, and serves the frontend.
