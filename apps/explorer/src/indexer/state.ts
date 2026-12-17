/** Persistent worker state: checkpoints, health, failure counters (PRD §5.1/5.2). */
import type { Db } from '../db/index.js';
import { logger } from '../log.js';

export interface IndexerStateRow {
  name: string;
  checkpoint: string | null;
  last_run_at: number | null;
  last_success_at: number | null;
  last_error: string | null;
  consecutive_failures: number;
  rows_processed: number;
  updated_at: number;
}

export async function getState(db: Db, name: string): Promise<IndexerStateRow | null> {
  const rows = await db.query<IndexerStateRow>('SELECT * FROM indexer_state WHERE name = ?', [name]);
  return rows[0] ?? null;
}

export async function loadCheckpoint<T>(db: Db, name: string, fallback: T): Promise<T> {
  const row = await getState(db, name);
  if (!row?.checkpoint) return fallback;
  try {
    return JSON.parse(row.checkpoint) as T;
  } catch {
    return fallback;
  }
}

export async function saveCheckpoint(db: Db, name: string, checkpoint: unknown, rowsDelta = 0): Promise<void> {
  const now = Date.now();
  await db.run(
    `INSERT INTO indexer_state (name, checkpoint, last_run_at, last_success_at, last_error, consecutive_failures, rows_processed, updated_at)
     VALUES (?, ?, ?, ?, NULL, 0, ?, ?)
     ON CONFLICT (name) DO UPDATE SET
       checkpoint = excluded.checkpoint,
       last_run_at = excluded.last_run_at,
       last_success_at = excluded.last_success_at,
       last_error = NULL,
       consecutive_failures = 0,
       rows_processed = indexer_state.rows_processed + excluded.rows_processed,
       updated_at = excluded.updated_at`,
    [name, JSON.stringify(checkpoint), now, now, rowsDelta, now],
  );
}

export async function recordFailure(db: Db, name: string, error: string): Promise<void> {
  const now = Date.now();
  await db.run(
    `INSERT INTO indexer_state (name, checkpoint, last_run_at, last_success_at, last_error, consecutive_failures, rows_processed, updated_at)
     VALUES (?, NULL, ?, NULL, ?, 1, 0, ?)
     ON CONFLICT (name) DO UPDATE SET
       last_run_at = excluded.last_run_at,
       last_error = excluded.last_error,
       consecutive_failures = indexer_state.consecutive_failures + 1,
       updated_at = excluded.updated_at`,
    [name, now, error.slice(0, 500), now],
  );
}

/**
 * Supervised loop: runs `tick` forever with exponential backoff on failure,
 * recording every outcome in `indexer_state`. Never exits on upstream errors —
 * the indexer must outlive node restarts (PRD §5.2 automatic recovery).
 */
export function supervise(
  component: string,
  db: Db,
  stateName: string,
  tick: () => Promise<number>,
  opts: { intervalMs: number; onError?: (err: unknown) => void },
): { stop: () => void } {
  const log = logger(component);
  let running = false;
  let stopped = false;
  let failures = 0;
  let timer: NodeJS.Timeout | null = null;

  const schedule = (ms: number) => {
    if (stopped) return;
    // Deliberately NOT unref'd: the supervisor timer is what keeps a worker
    // process alive between ticks.
    timer = setTimeout(run, ms);
  };

  const run = async () => {
    if (stopped || running) return;
    running = true;
    const started = Date.now();
    try {
      const rows = await tick();
      failures = 0;
      if (rows > 0) log.info('tick ok', { rows, took_ms: Date.now() - started });
      schedule(opts.intervalMs);
    } catch (err) {
      failures++;
      const msg = err instanceof Error ? err.message : String(err);
      opts.onError?.(err);
      log.error('tick failed', { err: msg, consecutive_failures: failures });
      try {
        await recordFailure(db, stateName, msg);
      } catch {
        /* db unavailable — keep retrying anyway */
      }
      const backoff = Math.min(opts.intervalMs * 2 ** Math.min(failures, 6), 30_000);
      schedule(backoff);
    } finally {
      running = false;
    }
  };

  schedule(0);
  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
