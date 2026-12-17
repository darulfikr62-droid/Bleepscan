/**
 * Live update feed (Server-Sent Events). The API watches indexer progress and
 * pushes `update` events to connected clients — the node itself has no
 * websocket, so BLEEPSCAN produces the live layer on top of indexed data.
 */
import type { Response } from 'express';
import type { Db } from '../db/index.js';

interface Snapshot {
  height: number;
  txCount: number;
  icCount: number;
  icUpdated: number;
}

export class LiveFeed {
  private clients = new Set<Response>();
  private timer: NodeJS.Timeout | null = null;
  private last: Snapshot = { height: -1, txCount: -1, icCount: -1, icUpdated: -1 };

  constructor(private readonly db: Db, intervalMs = 2000) {
    this.timer = setInterval(() => void this.poll(), intervalMs);
    this.timer.unref?.();
  }

  attach(res: Response): void {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: hello\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
    this.clients.add(res);
    res.on('close', () => this.clients.delete(res));
  }

  private broadcast(event: string, data: unknown): void {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.clients) {
      try {
        res.write(payload);
      } catch {
        this.clients.delete(res);
      }
    }
  }

  private async poll(): Promise<void> {
    try {
      const h = await this.db.query<{ v: number | null }>('SELECT MAX(height) as v FROM blocks');
      const t = await this.db.query<{ v: number | null }>('SELECT COUNT(*) as v FROM transactions');
      const i = await this.db.query<{ v: number | null; u: number | null }>(
        'SELECT COUNT(*) as v, MAX(updated_at) as u FROM interchain_messages',
      );
      const snap: Snapshot = {
        height: h[0]?.v ?? 0,
        txCount: t[0]?.v ?? 0,
        icCount: i[0]?.v ?? 0,
        icUpdated: i[0]?.u ?? 0,
      };
      if (
        snap.height === this.last.height &&
        snap.txCount === this.last.txCount &&
        snap.icUpdated === this.last.icUpdated
      ) {
        return;
      }
      this.last = snap;

      const [block, tx, ic] = await Promise.all([
        this.db.query('SELECT * FROM blocks WHERE height = ?', [snap.height]),
        this.db.query('SELECT * FROM transactions ORDER BY timestamp DESC, hash DESC LIMIT 1'),
        this.db.query('SELECT * FROM interchain_messages ORDER BY updated_at DESC LIMIT 1'),
      ]);
      this.broadcast('update', {
        height: snap.height,
        tx_count: snap.txCount,
        interchain_count: snap.icCount,
        latest_block: block[0] ?? null,
        latest_transaction: tx[0] ?? null,
        latest_interchain: ic[0] ?? null,
      });
    } catch {
      /* db busy — next tick retries */
    }
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    for (const res of this.clients) {
      try {
        res.end();
      } catch {
        /* ignore */
      }
    }
    this.clients.clear();
  }
}
