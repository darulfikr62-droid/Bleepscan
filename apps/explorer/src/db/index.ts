/**
 * Storage facade: SQLite (node:sqlite, zero native deps) by default,
 * PostgreSQL when DATABASE_URL is set (AWS RDS). Queries are written once
 * with `?` placeholders; the Postgres driver translates them to `$n`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { SCHEMA_SQL, postgresDialect, sqliteDialect, type SchemaDialect } from './schema.js';

export interface Db {
  readonly dialect: 'sqlite' | 'postgres';
  /** SELECT returning rows as objects. */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** INSERT/UPDATE/DELETE. Resolves with the number of affected rows. */
  run(sql: string, params?: unknown[]): Promise<number>;
  /** Run fn inside a transaction (rolled back on throw). */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Translate `?` placeholders to Postgres `$1..$n` (SQL contains no literal `?`). */
export function toPgParams(sql: string): string {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

// ── SQLite ────────────────────────────────────────────────────────────────────

import { DatabaseSync } from 'node:sqlite';

class SqliteDb implements Db {
  readonly dialect = 'sqlite' as const;
  private db: DatabaseSync;
  private txDepth = 0;

  constructor(file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    // Multi-process workers share one WAL file — wait instead of failing fast
    // on transient writer contention ("database is locked").
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(sqliteDialect.render(SCHEMA_SQL));
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    return stmt.all(...(params as never[])) as T[];
  }

  async run(sql: string, params: unknown[] = []): Promise<number> {
    const stmt = this.db.prepare(sql);
    const res = stmt.run(...(params as never[]));
    return Number(res.changes ?? 0);
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    if (this.txDepth > 0) return fn(this); // nested → join outer transaction
    this.txDepth++;
    this.db.exec('BEGIN');
    try {
      const result = await fn(this);
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* already rolled back */
      }
      throw err;
    } finally {
      this.txDepth--;
    }
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

// ── PostgreSQL ────────────────────────────────────────────────────────────────

class PostgresDb implements Db {
  readonly dialect = 'postgres' as const;
  private poolPromise: Promise<import('pg').Pool> | null = null;
  private txClient: import('pg').PoolClient | null = null;

  constructor(private readonly dsn: string) {}

  /** Lazy dynamic import so SQLite-only deployments never load `pg`. */
  private pool(): Promise<import('pg').Pool> {
    if (!this.poolPromise) {
      this.poolPromise = import('pg').then((m) => new m.Pool({ connectionString: this.dsn, max: 10 }));
    }
    return this.poolPromise;
  }

  private async get(): Promise<{
    query: (sql: string, p?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number | null }>;
  }> {
    if (this.txClient) return this.txClient;
    return this.pool();
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const c = await this.get();
    const res = await c.query(toPgParams(sql), params);
    return res.rows as T[];
  }

  async run(sql: string, params: unknown[] = []): Promise<number> {
    const c = await this.get();
    const res = await c.query(toPgParams(sql), params);
    return res.rowCount ?? 0;
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    if (this.txClient) return fn(this);
    const pool = await this.pool();
    const client = await pool.connect();
    this.txClient = client;
    try {
      await client.query('BEGIN');
      const result = await fn(this);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* ignore */
      }
      throw err;
    } finally {
      this.txClient = null;
      client.release();
    }
  }

  async close(): Promise<void> {
    const pool = await this.pool();
    await pool.end();
  }
}

// ── Factory ───────────────────────────────────────────────────────────────────

let instance: Db | null = null;

export function createDb(): Db {
  if (config.db.url && config.db.url.startsWith('postgres')) {
    return new PostgresDb(config.db.url);
  }
  return new SqliteDb(config.db.url.startsWith('file:') ? config.db.url.slice(5) : config.db.file);
}

/** Process-wide shared connection (API + single-process dev runner). */
export function getDb(): Db {
  if (!instance) instance = createDb();
  return instance;
}

export async function closeDb(): Promise<void> {
  if (instance) {
    await instance.close();
    instance = null;
  }
}

export type { SchemaDialect };
