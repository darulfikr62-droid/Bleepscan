/**
 * BLEEPScan schema (PRD §5.3).
 *
 * One logical schema, two dialects: SQLite for local/autonomous operation and
 * PostgreSQL for AWS RDS. The only tokens are:
 *   {{PK}}   — surrogate primary key column
 * Numeric epoch times are BIGINT millis; flags are 0/1 integers; amounts are
 * decimal TEXT (matches the node's string serialization of microBLEEP).
 */

export interface SchemaDialect {
  name: 'sqlite' | 'postgres';
  /** Replaces {{PK}} with a dialect-appropriate auto-increment primary key. */
  render(sql: string): string;
}

export const sqliteDialect: SchemaDialect = {
  name: 'sqlite',
  render: (sql) => sql.replaceAll('{{PK}}', 'id INTEGER PRIMARY KEY AUTOINCREMENT'),
};

export const postgresDialect: SchemaDialect = {
  name: 'postgres',
  render: (sql) => sql.replaceAll('{{PK}}', 'id BIGSERIAL PRIMARY KEY'),
};

export const SCHEMA_SQL = `
-- Indexed block records (canonical chain only).
CREATE TABLE IF NOT EXISTS blocks (
  height         BIGINT PRIMARY KEY,
  hash           TEXT NOT NULL UNIQUE,
  previous_hash  TEXT,
  tx_count       INTEGER NOT NULL DEFAULT 0,
  epoch          BIGINT,
  timestamp      BIGINT NOT NULL,
  proposer       TEXT,
  merkle_root    TEXT,
  consensus_mode TEXT,
  protocol_version INTEGER,
  shard_id       INTEGER,
  indexed_at     BIGINT NOT NULL
);

-- Transaction details.
CREATE TABLE IF NOT EXISTS transactions (
  hash          TEXT PRIMARY KEY,
  block_height  BIGINT NOT NULL,
  chain_id      TEXT,
  sender        TEXT NOT NULL,
  receiver      TEXT NOT NULL,
  amount        TEXT NOT NULL,
  timestamp     BIGINT NOT NULL,
  nonce         BIGINT,
  tx_index      INTEGER,
  indexed_at    BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tx_block ON transactions (block_height);
CREATE INDEX IF NOT EXISTS idx_tx_sender ON transactions (sender, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_tx_receiver ON transactions (receiver, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_tx_time ON transactions (timestamp DESC);

-- Execution receipts (from /rpc/tx/receipt/{hash}).
CREATE TABLE IF NOT EXISTS transaction_receipts (
  transaction_hash  TEXT PRIMARY KEY,
  status            TEXT,
  execution_status  TEXT,
  block_height      BIGINT,
  block_hash        TEXT,
  transaction_index INTEGER,
  confirmations     BIGINT,
  state_root        TEXT,
  indexed_at        BIGINT NOT NULL
);

-- Address information (aggregate counters maintained by the indexer).
CREATE TABLE IF NOT EXISTS accounts (
  address           TEXT PRIMARY KEY,
  balance           TEXT,
  nonce             BIGINT,
  first_seen_height BIGINT,
  last_seen_height  BIGINT,
  tx_count          BIGINT NOT NULL DEFAULT 0,
  sent_count        BIGINT NOT NULL DEFAULT 0,
  received_count    BIGINT NOT NULL DEFAULT 0,
  updated_at        BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_accounts_updated ON accounts (updated_at DESC);

-- Token transfer records (reserved for future BEEP/BEPEP-20 style tokens;
-- native value transfers are represented directly by transactions rows).
CREATE TABLE IF NOT EXISTS token_transfers (
  {{PK}},
  token_address  TEXT NOT NULL,
  token_symbol   TEXT,
  from_address   TEXT NOT NULL,
  to_address     TEXT NOT NULL,
  amount         TEXT NOT NULL,
  block_height   BIGINT NOT NULL,
  tx_hash        TEXT NOT NULL,
  log_index      INTEGER,
  timestamp      BIGINT NOT NULL,
  indexed_at     BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tt_token ON token_transfers (token_address, block_height DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tt_tx_log ON token_transfers (tx_hash, COALESCE(log_index, 0));

-- Validator information.
CREATE TABLE IF NOT EXISTS validators (
  id              TEXT PRIMARY KEY,
  stake           TEXT,
  status          TEXT,
  reputation      INTEGER,
  joined_epoch    BIGINT,
  total_slashed   TEXT,
  can_participate INTEGER,
  updated_at      BIGINT NOT NULL
);

-- Periodic network statistics snapshots.
CREATE TABLE IF NOT EXISTS network_stats (
  {{PK}},
  ts                 BIGINT NOT NULL,
  latest_height      BIGINT,
  total_transactions BIGINT,
  validator_count    INTEGER,
  total_stake        TEXT,
  avg_block_time_ms  BIGINT,
  blocks_per_min     REAL,
  circulating_supply TEXT,
  source             TEXT
);
CREATE INDEX IF NOT EXISTS idx_stats_ts ON network_stats (ts DESC);

-- Indexing checkpoints + worker health (autonomous recovery state).
CREATE TABLE IF NOT EXISTS indexer_state (
  name               TEXT PRIMARY KEY,
  checkpoint         TEXT,
  last_run_at        BIGINT,
  last_success_at    BIGINT,
  last_error         TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  rows_processed     BIGINT NOT NULL DEFAULT 0,
  updated_at         BIGINT NOT NULL
);

-- Cross-chain message records (correlated across both networks).
CREATE TABLE IF NOT EXISTS interchain_messages (
  intent_id        TEXT PRIMARY KEY,
  source_network   TEXT NOT NULL,
  dest_network     TEXT NOT NULL,
  direction        TEXT,
  source_tx_hash   TEXT,
  dest_tx_hash     TEXT,
  source_block     BIGINT,
  dest_block       BIGINT,
  status           TEXT NOT NULL,          -- submitted|pending|confirmed|verified|relayed|completed|failed|expired
  source_status    TEXT,                   -- raw BLEEP Connect lifecycle state
  dest_status      TEXT,                   -- raw Sepolia side state
  sender           TEXT,
  recipient        TEXT,
  amount           TEXT,
  min_dest_amount  TEXT,
  created_at       BIGINT,
  updated_at       BIGINT NOT NULL,
  completed_at     BIGINT,
  failure_reason   TEXT,
  raw_source       TEXT,
  raw_dest         TEXT
);
CREATE INDEX IF NOT EXISTS idx_ic_status ON interchain_messages (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ic_updated ON interchain_messages (updated_at DESC);

-- Smart contract events observed on external networks (Sepolia).
CREATE TABLE IF NOT EXISTS contract_events (
  {{PK}},
  network     TEXT NOT NULL,
  contract    TEXT NOT NULL,
  event_name  TEXT NOT NULL,
  intent_id   TEXT,
  block_number BIGINT NOT NULL,
  block_hash  TEXT,
  tx_hash     TEXT NOT NULL,
  tx_index    INTEGER,
  log_index   INTEGER NOT NULL,
  status      TEXT,                         -- success | failed | unknown
  timestamp   BIGINT,
  params      TEXT,                         -- JSON-encoded event parameters
  indexed_at  BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_event ON contract_events (network, tx_hash, log_index);
CREATE INDEX IF NOT EXISTS idx_events_intent ON contract_events (intent_id);
CREATE INDEX IF NOT EXISTS idx_events_block ON contract_events (network, block_number DESC);
`;
