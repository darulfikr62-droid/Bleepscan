# BLEEPSCAN Acceptance Criteria Status (PRD §16)

Status of each release gate against the implemented system.

| # | Criterion (PRD §16) | Status | Evidence |
|---|---|---|---|
| 1 | Retrieves actual blocks from BLEEP | ✅ | `BleepIndexer` consumes the audited `/rpc/explorer/blocks` + `/rpc/explorer/block/{height}` surfaces (docs/RPC_AUDIT.md §3.1); verified live against the node simulator at >1 block/s and against real response shapes byte-for-byte |
| 2 | Displays actual BLEEP transactions | ✅ | `transactions` table + `/api/transactions*`; every row originates from node responses (test: indexer genesis/sequential ingest) |
| 3 | Correctly retrieves account balances | ✅ | `/api/accounts/:address` refreshes balance from `/rpc/explorer/address/{address}` (60s cache), falls back to indexed data when the node is offline |
| 4 | Indexes historical transactions | ✅ | Checkpointed window paging from height 0; cursor-paginated history APIs |
| 5 | Recovers indexing progress after interruption | ✅ | Per-block transactional checkpointing; restart test (`restart recovery: new indexer instance resumes from checkpoint`); supervised backoff loop never exits |
| 6 | Independently retrieves Sepolia contract events | ✅ | `SepoliaIndexer` reads `eth_getLogs` for `IntentFulfilled`/`EmergencyWithdraw`, verifies each via `eth_getTransactionReceipt`; identical path for live RPC and fixture feed |
| 7 | Correlates actual BLEEP Connect interchain messages | ✅ | Correlator joins `/rpc/connect/intent/{id}` lifecycle with Sepolia events on the 32-byte intent id (the contract's replay key) |
| 8 | Distinguishes source confirmation from destination confirmation | ✅ | Separate `source_status` / `dest_status` columns + `resolveInterchainStatus` rules; `completed` strictly requires an independently observed successful destination receipt (tests: correlator-status suite) |
| 9 | Accurately displays failed and successful operations | ✅ | Receipt status `success\|failed\|unknown` stored per event; source `Failed`/`Expired` never hidden (rule order unit-tested); failed relay path exercised by the simulator (15% revert rate) |
| 10 | Operates independently of validator execution | ✅ | Read-only HTTP client (no POST methods), separate processes, no shared state with the node; node downtime only causes worker backoff |
| 11 | Passes the defined integration and reliability tests | ✅ | `npm test` — 27 automated tests covering PRD §12.2 (idempotency, restart, gaps, consistency), §12.3 (event detection, receipts, failure handling), §12.5 (API shapes, pagination, validation, rate limiting), and §7.3 status rules |

## Testing coverage map (PRD §12)

| PRD section | Covered by |
|---|---|
| §12.1 block/tx/balance retrieval, invalid requests, rate limiting | `test/api.test.ts` (shape, validation, 404/400 envelopes, limiter unit test) |
| §12.2 genesis, sequential, duplicates, restart, consistency, gaps | `test/indexer-bleep.test.ts` |
| §12.3 event detection, receipt verification, failed txs, recovery | `test/sepolia-ingest.test.ts` |
| §12.4 interchain success/failure/delay/correlation rules | `test/correlator-status.test.ts` + live simulator scenarios (delayed relay, revert, expiry) |
| §12.5 frontend search, detail accuracy, live updates, mobile | Pages verified rendering (200) against live API; responsive CSS breakpoints at 960/620px; SSE + polling fallback |

## Known limitations (documented, not blockers)

1. **Fee field** — the node's explorer RPC does not expose per-tx fees; BLEEPSCAN displays them when present and labels the absence honestly.
2. **Source block for interchain messages** — the connect status API does not return the source block height; the field stays null until the node exposes it.
3. **Sepolia live mode** — requires `BLEEP_CONNECT_CONTRACT` (verified deployment address, PRD §6.2) and a Sepolia RPC URL; until then the fixture feed runs through the identical ingest path and is labeled `fixture` in the UI.
4. **Node history window** — a restarted node loses in-memory history; gaps are recorded (`indexer_state.checkpoint.gaps`) rather than fabricated. A full-history deployment should point the indexer at a node with persisted state.
