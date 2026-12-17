# BLEEPSCAN Explorer API

Base URL: `/api` · Interactive docs: `GET /api/docs` · Machine spec: `GET /api/openapi.json`

## Conventions

- All responses are JSON; errors use `{ "error": { "code", "message" } }`.
- Pagination is keyset-based: pass `limit` (1–100) and `cursor` (from `next_cursor`).
- Timestamps are unix **seconds**; amounts are decimal strings in **microBLEEP** (1 BLEEP = 1e8) unless noted.
- Rate limit: token bucket per client IP (`API_RATE_LIMIT`/min). Exceeding it returns `429` with `Retry-After`.
- Live updates: `GET /api/stream` (Server-Sent Events; `hello` on connect, `update` when indexed data advances).

## Endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/api/network` | Network identity (`chain_id`, name), upstream modes (`bleep: live\|sim`, `sepolia: live\|fixture`), token config, indexer states |
| GET | `/api/stats` | Latest height, totals, tx/hour, avg block time, interchain completed/total, latest stats snapshot |
| GET | `/api/blocks` | Latest blocks — `?limit&cursor` |
| GET | `/api/blocks/:height` | `{ block, transactions, receipts }` |
| GET | `/api/transactions` | `?limit&cursor&address` (address = sender OR receiver) |
| GET | `/api/transactions/:hash` | `{ transaction, receipt, block }` |
| GET | `/api/accounts/:address` | `{ account, live_balance, upstream }` — balance refreshed from the node (60s cache) |
| GET | `/api/accounts/:address/transactions` | Account history, `?limit&cursor` |
| GET | `/api/validators` | `{ validators, count, active_count, total_stake }` |
| GET | `/api/tokens` | Genesis token info (BLEEP, 8 decimals, max supply 200,000,000) + circulating supply |
| GET | `/api/interchain` | `?status&limit&cursor` — status ∈ submitted, pending, confirmed, verified, relayed, completed, failed, expired |
| GET | `/api/interchain/:id` | `{ message, events }` — full lifecycle + destination contract events |
| GET | `/api/contracts` | Tracked contracts (configured or observed) + observed event sources |
| GET | `/api/search?q=` | Classifies hashes, heights, block hashes, addresses, intent ids → `{ type, found, target }` |
| GET | `/api/health` | Indexer states, DB dialect, upstream modes, failure counters |
| GET | `/api/stream` | SSE live feed |
| GET | `/api/docs` · `/api/openapi.json` | Documentation |

## Status semantics (interchain)

`completed` is only possible when the destination transaction receipt was **independently observed as successful** on Ethereum Sepolia *and* the source reached a confirmation stage. A source-only success tops out at `verified`. See `docs/ARCHITECTURE.md` §5 for the exact state machine.

## Examples

```bash
# latest blocks
curl 'http://localhost:4010/api/blocks?limit=5'

# transaction detail
curl 'http://localhost:4010/api/transactions/<64-hex-hash>'

# interchain lifecycle
curl 'http://localhost:4010/api/interchain?status=completed'
curl 'http://localhost:4010/api/interchain/<64-hex-intent-id>'

# global search
curl 'http://localhost:4010/api/search?q=1234'

# live stream
curl -N 'http://localhost:4010/api/stream'
```
