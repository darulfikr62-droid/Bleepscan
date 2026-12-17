# BLEEPSCAN

### Explore. Verify. Connect.

*An independent transparency and observability layer for the BLEEP ecosystem.*

BLEEPSCAN is a blockchain explorer and network-observability platform for the **BLEEP blockchain** and its interoperability with **Ethereum Sepolia** through **BLEEP Connect**. It indexes blocks, transactions, accounts and validators, monitors network health, and correlates interchain operations end-to-end — always showing **what BLEEP actually does, not what the system claims to do**.

---

## What's in this repository

| Path | Component |
|---|---|
| `docs/RPC_AUDIT.md` | Phase 1 audit of the BLEEP-v1 backend & RPC (the interfaces BLEEPSCAN integrates with) |
| `docs/ARCHITECTURE.md` | System design, data flows, interchain state machine, failure handling |
| `docs/API.md` | Explorer API reference (`/api/*`) |
| `docs/DEPLOYMENT_AWS.md` | AWS deployment mapping (PRD §10) |
| `docs/ACCEPTANCE.md` | Acceptance criteria status (PRD §16) + test coverage map |
| `apps/explorer` | Backend: BLEEP indexer · Sepolia indexer · interchain correlator · Explorer API · local simulator |
| `apps/web` | Next.js explorer frontend |
| `deploy/docker-compose.yml` | Reference multi-process topology |
| `scripts/` | `start-stack.sh` / `stop-stack.sh` |

## Quick start (zero configuration — autonomous demo mode)

Requires Node.js ≥ 22.5.

```bash
npm install
npm run stack          # simulator + 3 indexer workers + API + web
# open http://localhost:3000
```

With no environment variables, BLEEPSCAN runs the whole pipeline against a **bundled simulator** that speaks the exact audited `bleep-rpc` REST shapes and a Sepolia JSON-RPC surface, continuously producing blocks, transactions, BLEEP Connect intents and destination events — so every feature (including failed/expired/delayed interchain paths) is exercisable offline. The UI labels upstreams honestly: `BLEEP: local simulator`, `Sepolia: fixture feed`.

Stop everything with `npm run stack:stop`.

### Connect it to real networks

```bash
cp .env.example .env
# point at a live BLEEP node + Sepolia RPC + verified BleepFulfill address
BLEEP_RPC_URL=https://<your-bleep-node>:8545
SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.example
BLEEP_CONNECT_CONTRACT=0x…        # verified BLEEP Connect deployment
DATABASE_URL=postgres://…         # AWS RDS PostgreSQL (default is SQLite)
```

Setting the URLs flips upstream mode to `live` automatically; the same client/indexer/correlator code paths run unchanged.

## Running the pieces individually

```bash
npm run sim               # local devnet stand-in (BLEEP REST + Sepolia JSON-RPC) :8546
npm run indexer           # BLEEP block indexer worker
npm run sepolia-indexer   # Sepolia event indexer worker
npm run api               # Explorer API :4010  (docs at /api/docs)
npm run web               # Next.js frontend :3000 (proxies /api → API)
```

Or all indexers in one process: `npm run dev -w bleepscan-explorer`.

## Tests & type checks

```bash
npm run typecheck         # both workspaces
npm test                  # 27 tests: idempotency, restart recovery, gap detection,
                          # Sepolia ingest, interchain status rules, API behavior
```

## Architecture at a glance

```
BLEEP node (REST) ──► bleep-indexer ─┐
Sepolia RPC (JSON) ─► sepolia-indexer ─┼─► storage (SQLite/Postgres) ─► Explorer API ─► Next.js
                     correlator ───────┘         (blocks, txs, accounts,
                                                  validators, contract_events,
                                                  interchain_messages)
```

- **Read-only by construction** — no admin, signing, or consensus surface is ever touched.
- **Checkpointed & idempotent** — every block applies in one transaction; restarts resume exactly; re-processing is a no-op; upstream history gaps are recorded, never fabricated.
- **Destination-first interchain truth** — `completed` requires an independently verified Sepolia receipt; source success alone never suffices (PRD §7.3).
- **Autonomous workers** — exponential backoff, structured JSON logs, persisted health in `indexer_state`.

## Status

Implements PRD phases 1–8 (audit, RPC integration, indexer, database, Explorer API, Sepolia integration, interchain tracking, frontend) with phase 9 (AWS) documented in `docs/DEPLOYMENT_AWS.md` and phase 10 verification tracked in `docs/ACCEPTANCE.md`.

*Part of the [BLEEP Ecosystem](https://github.com/darulfikr62-droid/BLEEP-v1).*
