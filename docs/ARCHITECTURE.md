# BLEEPSCAN Architecture

**Explore. Verify. Connect.** An independent, read-only observability layer for the BLEEP ecosystem.

## 1. Design principles

1. **Observational only** — BLEEPSCAN reads public HTTP surfaces of a BLEEP node and an Ethereum Sepolia RPC. It never links against consensus code, never signs, never submits transactions, never holds validator keys (PRD §11, §14).
2. **Durable over live** — the node serves chain history from memory; BLEEPSCAN's indexer is the system of record for explorer data, with persistent checkpoints so any interruption resumes exactly where it stopped (PRD §5.2).
3. **Both sides or nothing** — an interchain operation is only reported `completed` when the destination transaction is *independently* observed and verified on Sepolia. Source success alone caps the status at `confirmed`/`verified` (PRD §7.3).
4. **Autonomous operation** — every worker self-heals: exponential backoff on failure, structured JSON logs, health state persisted in `indexer_state`, gap detection instead of fabrication when upstream history is missing.
5. **One build, two worlds** — with zero configuration the stack runs against a bundled simulator (autonomous demo); pointing `BLEEP_RPC_URL` / `SEPOLIA_RPC_URL` at real networks switches the exact same code paths to live mode.

## 2. Component diagram

```
                        ┌──────────────────────────────┐
                        │  BLEEP node (bleep-rpc :8545)│  read-only REST
                        │  /rpc/explorer/*  /rpc/health│◄──────────────┐
                        └──────────────────────────────┘               │
                                                                       │
┌──────────────────────┐   JSON-RPC (eth_*)   ┌──────────────────┐      │
│ Ethereum Sepolia RPC │◄────────────────────│ Sepolia indexer  │      │
│ BleepFulfill contract│                      │ (worker)         │      │
└──────────────────────┘                      └────────┬─────────┘      │
                                                       │                │
                     ┌─────────────────────────────────┼────────────────┤
                     │           Explorer storage (SQLite / Postgres)   │
                     │  blocks · transactions · receipts · accounts     │
                     │  validators · network_stats · indexer_state      │
                     │  contract_events · interchain_messages           │
                     └───────┬──────────────────────────┬───────────────┘
                             │                          │
                    ┌────────▼────────┐        ┌────────▼────────┐
                    │  BLEEP indexer  │        │  Correlator     │
                    │  (worker)       │        │  (worker)       │
                    └────────┬────────┘        └────────┬────────┘
                             │                          │
                     ┌───────▼──────────────────────────▼───────┐
                     │        Explorer API  (:4010)             │
                     │  REST /api/* · SSE /api/stream           │
                     │  rate limit · validation · OpenAPI       │
                     └───────────────────┬──────────────────────┘
                                         │ same-origin /api proxy
                     ┌───────────────────▼──────────────────────┐
                     │   Next.js frontend (:3000)               │
                     │   dashboard · blocks · txs · addresses   │
                     │   validators · interchain · contracts    │
                     └──────────────────────────────────────────┘

     ┌──────────────────────────────────────────────────────────────┐
     │  Simulator (:8546) — bundled devnet stand-in                 │
     │  serves audited bleep-rpc REST shapes + Sepolia JSON-RPC     │
     │  autonomously produces blocks, txs, intents, Sepolia events  │
     └──────────────────────────────────────────────────────────────┘
```

## 3. Processes

| Process | Entry | Role |
|---|---|---|
| `bleep-sim` | `apps/explorer/src/bin/sim.ts` | Local devnet: BLEEP REST + Sepolia JSON-RPC surfaces, continuous block production, BLEEP Connect intent lifecycle |
| `bleep-indexer` | `apps/explorer/src/bin/bleep-indexer.ts` | Sequential canonical-chain ingestion, receipts, accounts, validators, stats, reconciliation |
| `sepolia-indexer` | `apps/explorer/src/bin/sepolia-indexer.ts` | `eth_getLogs` watcher for `IntentFulfilled` / `EmergencyWithdraw` with receipt verification |
| `correlator` | `apps/explorer/src/bin/correlator.ts` | Joins side A (intent lifecycle) + side B (Sepolia events) into `interchain_messages` |
| `explorer-api` | `apps/explorer/src/bin/api.ts` | REST API, SSE feed, docs, rate limiting |
| `bleepscan-web` | `apps/web` (Next.js) | Frontend; proxies `/api/*` server-side to the API |

`npm run dev` (explorer workspace) runs sim + all three workers in one process for local development. Production runs each worker separately (see `docs/DEPLOYMENT_AWS.md`).

## 4. Data flow — blocks

1. `bleep-indexer` reads `/rpc/health` for the tip, then pages `/rpc/explorer/blocks?limit&before` windows from its checkpoint forward.
2. Each block detail is fetched (`/rpc/explorer/block/{height}`) and applied **in one database transaction**: block row → transaction rows (insert-if-new) → account counter increments (only when the tx row is new → idempotent) → receipts (`/rpc/tx/receipt/{hash}`) → checkpoint advance.
3. A crash mid-block rolls back atomically; the next tick re-applies from the last checkpoint. Re-processing a completed range is a provable no-op (test: *idempotent: reprocessing the same range changes nothing*).
4. Every N ticks a **reconciliation** pass re-hashes the most recent stored blocks against the node and repairs inconsistencies (reorg handling).
5. If upstream history is missing (node in-memory restart), the gap is **recorded** in the checkpoint (`gaps[]`) and indexed data is never fabricated.

## 5. Data flow — interchain (the hard part)

```
BLEEP side (side A)                     Sepolia side (side B)
──────────────────                      ─────────────────────
/pending → discover intent              eth_getLogs(IntentFulfilled)
/intent/{id} → lifecycle state          eth_getTransactionReceipt → status
Created → EscrowLocked → …              log present? receipt success?
  → ExecutionCompleted(dest_tx)
        │                                       │
        └──────────► correlator ◄───────────────┘
                        │
                        ▼
              interchain_messages.status
   submitted → pending → confirmed → verified → relayed → completed
                 ↘ failed ↗              ↘ expired
```

Status resolution (`resolveInterchainStatus`, unit-tested):

| Rule | Condition | Status |
|---|---|---|
| 1 | dest receipt **success** AND source stage ∈ {confirmed, verified, settled, expired} | `completed` |
| 2 | dest receipt failed OR source failed | `failed` |
| 3 | destination evidence observed (event or receipt) | `relayed` |
| 4 | source expired without destination delivery | `expired` |
| 5 | source proof/settlement without destination evidence | `verified` |
| 6 | source ExecutionCompleted only | `confirmed` |
| 7 | source escrow/auction/execution | `pending` |
| 8 | intent known only | `submitted` |

This encodes PRD §7.3: *the platform must not report a destination transaction as completed merely because the source transaction succeeded* — and conversely, a source `Failed` never hides behind a destination success (rule 2 fires before rule 1 can, because rule 1 requires a non-failed source stage).

## 6. Storage

- **Default:** SQLite (`node:sqlite`, zero native dependencies) at `data/bleepscan.sqlite`, WAL mode — runs anywhere, ideal for autonomous/demo operation.
- **Production:** any `postgres://` `DATABASE_URL` → `pg` pool (AWS RDS). One logical schema (`src/db/schema.ts`), dialect tokens for surrogate keys, `?` placeholders translated to `$n`, timestamps as BIGINT epoch-millis, flags as 0/1 — identical queries on both engines.
- Keyset (cursor) pagination everywhere; no OFFSET scans.

## 7. Frontend

Next.js 15 (App Router), all pages client-rendered against **same-origin** `/api/*` (the Next server proxies to the API — the browser never sees an internal host). Live updates via `EventSource('/api/stream')` with automatic polling fallback. Responsive dark theme; global search classifies hashes/heights/addresses/intent ids server-side then routes.

## 8. Failure handling (autonomous behavior)

| Failure | Behavior |
|---|---|
| Node/RPC down | worker logs, increments `consecutive_failures`, retries with exponential backoff (cap 30s), never exits |
| Crash mid-ingest | DB transaction rollback; checkpoint unchanged; next tick resumes |
| Node history lost | gap recorded in checkpoint, indexing continues at first available height |
| Reorg / hash mismatch | reconciliation deletes + reindexes affected height |
| Sepolia RPC down | backoff; checkpoint `lastScanned` unchanged → no data loss, no double-count (unique event key) |
| API DB busy | SSE poll swallows and retries; requests return errors in the standard envelope |
| Correlator sees dest-only event | adopts message as `relayed`, keeps polling side A to fill source state |

## 9. Security posture (PRD §11)

- Read-only by construction: the BLEEP client has no POST methods; admin/tx routes are unreachable through BLEEPSCAN.
- Per-IP token-bucket rate limiting with `Retry-After` on 429.
- Strict input validation (hash/address/height/inturn formats) before any SQL.
- No secrets in code; environment-only configuration (`config.ts` is the single env reader).
- The frontend never holds keys; BLEEPSCAN does not implement signing.
