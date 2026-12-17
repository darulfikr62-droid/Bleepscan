/**
 * Explorer API routes (PRD §8): consistent JSON envelopes, keyset
 * pagination, filtering, input validation, and global search.
 */
import { Router, type Request, type Response, type NextFunction, type RequestHandler } from 'express';
import { config } from '../config.js';
import type { Db } from '../db/index.js';
import { bleepClient } from '../clients/bleep.js';
import type { LiveFeed } from './sse.js';

const HEX64 = /^[0-9a-fA-F]{64}$/;
const ETH_ADDR = /^0x[0-9a-fA-F]{40}$/;
const BLEEP_ADDR = /^BLEEP1[0-9a-fA-F]{20,}$/;

/** Wrap async handlers so rejections hit the error middleware. */
const h =
  (fn: (req: Request, res: Response) => Promise<void> | void): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

function badRequest(res: Response, message: string): void {
  res.status(400).json({ error: { code: 'bad_request', message } });
}

function notFound(res: Response, message: string): void {
  res.status(404).json({ error: { code: 'not_found', message } });
}

function limitOf(req: Request, fallback = 25, max = 100): number {
  const raw = Number(req.query.limit ?? fallback);
  if (!Number.isFinite(raw) || raw < 1) return fallback;
  return Math.min(Math.floor(raw), max);
}

export function createApiRouter(db: Db, feed: LiveFeed): Router {
  const router = Router();

  // ── Network ────────────────────────────────────────────────────────────────
  router.get(
    '/network',
    h(async (_req, res) => {
      const tip = await db.query<{ h: number | null }>('SELECT MAX(height) as h FROM blocks');
      const state = await db.query<{ name: string; last_success_at: number | null; last_error: string | null }>(
        'SELECT name, last_success_at, last_error FROM indexer_state',
      );
      res.json({
        name: config.network.name,
        chain_id: config.network.chainId,
        latest_indexed_height: tip[0]?.h ?? 0,
        upstream: {
          bleep: config.bleep.mode, // live | sim
          sepolia: config.sepolia.mode, // live | fixture
          sepolia_chain_id: config.sepolia.chainId,
        },
        token: config.network.token,
        indexers: state,
        tagline: 'Explore. Verify. Connect.',
      });
    }),
  );

  // ── Faucet ──────────────────────────────────────────────────────────────────
  // The explorer's only write path: a thin, validated pass-through to the
  // node's free testnet faucet (POST /faucet/{address} + GET /faucet/status).
  // It moves no authorized funds (no auth on the node route by design) and
  // tx-submission (/rpc/tx) is still never proxied — see docs/API.md.
  router.get(
    '/faucet/status',
    h(async (_req, res) => {
      const up = await bleepClient.faucetStatus();
      res.status(up.status).json(up.body ?? {});
      return;
    }),
  );

  router.post(
    '/faucet/:address',
    h(async (req, res) => {
      const address = String(req.params.address ?? '');
      if (!/^BLEEP1[0-9a-fA-F]{40}$/.test(address)) {
        return badRequest(res, 'Invalid BLEEP address (expected BLEEP1 + 40 hex chars)');
      }
      const fwd = req.headers['x-forwarded-for'];
      const clientIp = (typeof fwd === 'string' && fwd.split(',')[0].trim()) || req.ip || 'unknown';
      const up = await bleepClient.faucet(address, clientIp);
      // Node errors are { error: "..." } — normalize into the explorer envelope
      // so clients see one error shape; status codes pass through unchanged.
      const body = up.body as Record<string, unknown> | null;
      if (up.status >= 400 && body && typeof body.error === 'string') {
        res.status(up.status).json({ error: { code: 'faucet_rejected', message: body.error } });
        return;
      }
      res.status(up.status).json(up.body ?? {});
      return;
    }),
  );

  // ── Stats ──────────────────────────────────────────────────────────────────
  router.get(
    '/stats',
    h(async (_req, res) => {
      const tip = await db.query<{ h: number | null }>('SELECT MAX(height) as h FROM blocks');
      const totalTx = await db.query<{ v: number | null }>('SELECT COUNT(*) as v FROM transactions');
      const accounts = await db.query<{ v: number | null }>('SELECT COUNT(*) as v FROM accounts');
      const validators = await db.query<{ v: number | null }>('SELECT COUNT(*) as v FROM validators');
      const ic = await db.query<{ v: number | null }>(
        "SELECT COUNT(*) as v FROM interchain_messages WHERE status = 'completed'",
      );
      const icTotal = await db.query<{ v: number | null }>('SELECT COUNT(*) as v FROM interchain_messages');
      const avg = await db.query<{ a: number | null }>(
        `SELECT AVG(delta) as a FROM (
           SELECT timestamp - LAG(timestamp) OVER (ORDER BY height) as delta
           FROM blocks WHERE height > (SELECT MAX(height) - 20 FROM blocks)
         ) WHERE delta IS NOT NULL`,
      );
      const recent = await db.query<{ v: number | null }>(
        'SELECT COUNT(*) as v FROM transactions WHERE timestamp > ?',
        [Math.floor(Date.now() / 1000) - 3600],
      );
      const lastStats = await db.query<Record<string, unknown>>(
        'SELECT * FROM network_stats ORDER BY ts DESC LIMIT 1',
      );
      res.json({
        latest_height: tip[0]?.h ?? 0,
        total_transactions: totalTx[0]?.v ?? 0,
        total_accounts: accounts[0]?.v ?? 0,
        validator_count: validators[0]?.v ?? 0,
        transactions_last_hour: recent[0]?.v ?? 0,
        avg_block_time_ms: avg[0]?.a != null ? Math.round(Number(avg[0].a) * 1000) : null,
        interchain_completed: ic[0]?.v ?? 0,
        interchain_total: icTotal[0]?.v ?? 0,
        snapshot: lastStats[0] ?? null,
        updated_at: Date.now(),
      });
    }),
  );

  // ── Blocks ─────────────────────────────────────────────────────────────────
  router.get(
    '/blocks',
    h(async (req, res) => {
      const limit = limitOf(req, 25);
      const before = req.query.cursor !== undefined ? Number(req.query.cursor) : undefined;
      const rows =
        before !== undefined && Number.isFinite(before)
          ? await db.query('SELECT * FROM blocks WHERE height < ? ORDER BY height DESC LIMIT ?', [before, limit])
          : await db.query('SELECT * FROM blocks ORDER BY height DESC LIMIT ?', [limit]);
      const tip = await db.query<{ h: number | null }>('SELECT MAX(height) as h FROM blocks');
      res.json({
        blocks: rows,
        latest_height: tip[0]?.h ?? 0,
        next_cursor: rows.length === limit ? String(rows[rows.length - 1].height) : null,
      });
    }),
  );

  router.get(
    '/blocks/:height',
    h(async (req, res) => {
      if (!/^\d+$/.test(req.params.height)) return badRequest(res, 'Block height must be a non-negative integer.');
      const height = Number(req.params.height);
      const rows = await db.query<Record<string, unknown>>('SELECT * FROM blocks WHERE height = ?', [height]);
      if (rows.length === 0) return notFound(res, `Block ${height} is not indexed.`);
      const txs = await db.query(
        'SELECT * FROM transactions WHERE block_height = ? ORDER BY tx_index ASC',
        [height],
      );
      const receipts = await db.query(
        `SELECT r.* FROM transaction_receipts r JOIN transactions t ON t.hash = r.transaction_hash
         WHERE t.block_height = ?`,
        [height],
      );
      res.json({ block: rows[0], transactions: txs, receipts });
    }),
  );

  // ── Transactions ───────────────────────────────────────────────────────────
  const txQuery = (address?: string, cursor?: string) => {
    const params: unknown[] = [];
    let where = '';
    if (address) {
      where = ' WHERE (sender = ? OR receiver = ?)';
      params.push(address, address);
    }
    if (cursor) {
      const [tsRaw, hashRaw] = cursor.split(':');
      const ts = Number(tsRaw);
      if (Number.isFinite(ts) && hashRaw) {
        where += where ? ' AND' : ' WHERE';
        where += ' (timestamp < ? OR (timestamp = ? AND hash < ?))';
        params.push(ts, ts, hashRaw);
      }
    }
    return { where, params };
  };

  router.get(
    '/transactions',
    h(async (req, res) => {
      const limit = limitOf(req, 25);
      const address = typeof req.query.address === 'string' ? req.query.address : undefined;
      if (address && !(BLEEP_ADDR.test(address) || ETH_ADDR.test(address))) {
        return badRequest(res, 'Invalid address format.');
      }
      const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
      const { where, params } = txQuery(address, cursor);
      const rows = await db.query(
        `SELECT * FROM transactions${where} ORDER BY timestamp DESC, hash DESC LIMIT ?`,
        [...params, limit],
      );
      const nextCursor =
        rows.length === limit
          ? `${(rows[rows.length - 1] as { timestamp: number }).timestamp}:${(rows[rows.length - 1] as { hash: string }).hash}`
          : null;
      res.json({ transactions: rows, next_cursor: nextCursor });
    }),
  );

  router.get(
    '/transactions/:hash',
    h(async (req, res) => {
      const hash = req.params.hash.toLowerCase();
      if (!HEX64.test(hash)) return badRequest(res, 'Transaction hash must be 64 hex characters.');
      const rows = await db.query<Record<string, unknown>>('SELECT * FROM transactions WHERE hash = ?', [hash]);
      if (rows.length === 0) return notFound(res, `Transaction ${hash} is not indexed.`);
      const receipt = await db.query('SELECT * FROM transaction_receipts WHERE transaction_hash = ?', [hash]);
      const block = await db.query('SELECT * FROM blocks WHERE height = ?', [rows[0].block_height]);
      res.json({ transaction: rows[0], receipt: receipt[0] ?? null, block: block[0] ?? null });
    }),
  );

  // ── Accounts ───────────────────────────────────────────────────────────────
  router.get(
    '/accounts/:address',
    h(async (req, res) => {
      const address = req.params.address;
      if (!(BLEEP_ADDR.test(address) || ETH_ADDR.test(address))) {
        return badRequest(res, 'Invalid address format (expected BLEEP1… or 0x…).');
      }
      const rows = await db.query<Record<string, unknown>>('SELECT * FROM accounts WHERE address = ?', [address]);
      const agg = rows[0] ?? {
        address,
        balance: null,
        nonce: null,
        tx_count: 0,
        sent_count: 0,
        received_count: 0,
        first_seen_height: null,
        last_seen_height: null,
        updated_at: 0,
      };

      // Refresh live balance from the node (60s cache) — falls back to indexed.
      const stale = Date.now() - Number(agg.updated_at ?? 0) > 60_000;
      let live = false;
      if (stale || agg.balance === null) {
        try {
          const info = await bleepClient.address(address);
          await db.run(
            `INSERT INTO accounts (address, balance, nonce, first_seen_height, last_seen_height, tx_count, sent_count, received_count, updated_at)
             VALUES (?,?,?,?,?,0,0,0,?)
             ON CONFLICT (address) DO UPDATE SET balance = excluded.balance, nonce = excluded.nonce, updated_at = excluded.updated_at`,
            [address, info.balance, info.nonce, info.block_height, info.block_height, Date.now()],
          );
          (agg as Record<string, unknown>).balance = info.balance;
          (agg as Record<string, unknown>).nonce = info.nonce;
          live = true;
        } catch {
          /* upstream offline — serve indexed data */
        }
      }

      res.json({ account: agg, live_balance: live, upstream: config.bleep.mode });
    }),
  );

  router.get(
    '/accounts/:address/transactions',
    h(async (req, res) => {
      const address = req.params.address;
      if (!(BLEEP_ADDR.test(address) || ETH_ADDR.test(address))) {
        return badRequest(res, 'Invalid address format.');
      }
      const limit = limitOf(req, 25);
      const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
      const { where, params } = txQuery(address, cursor);
      const rows = await db.query(
        `SELECT * FROM transactions${where} ORDER BY timestamp DESC, hash DESC LIMIT ?`,
        [...params, limit],
      );
      const last = rows[rows.length - 1] as { timestamp: number; hash: string } | undefined;
      res.json({
        transactions: rows,
        next_cursor: rows.length === limit && last ? `${last.timestamp}:${last.hash}` : null,
      });
    }),
  );

  // ── Validators ─────────────────────────────────────────────────────────────
  router.get(
    '/validators',
    h(async (_req, res) => {
      const rows = await db.query('SELECT * FROM validators ORDER BY CAST(stake AS DECIMAL) DESC');
      const total = rows.reduce((sum, r) => sum + Number((r as { stake: string }).stake ?? 0), 0);
      const active = rows.filter((r) => (r as { can_participate: number }).can_participate === 1).length;
      res.json({ validators: rows, count: rows.length, active_count: active, total_stake: String(total) });
    }),
  );

  // ── Tokens ─────────────────────────────────────────────────────────────────
  router.get(
    '/tokens',
    h(async (_req, res) => {
      const lastStats = await db.query<{ circulating_supply: string | null; total_stake: string | null }>(
        'SELECT circulating_supply, total_stake FROM network_stats ORDER BY ts DESC LIMIT 1',
      );
      res.json({
        tokens: [
          {
            symbol: config.network.token.symbol,
            name: config.network.token.name,
            decimals: config.network.token.decimals,
            max_supply: config.network.token.maxSupplyMicro,
            circulating_supply: lastStats[0]?.circulating_supply ?? null,
            type: 'native',
            network: config.network.name,
          },
        ],
      });
    }),
  );

  // ── Interchain ─────────────────────────────────────────────────────────────
  router.get(
    '/interchain',
    h(async (req, res) => {
      const limit = limitOf(req, 25);
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const allowed = ['submitted', 'pending', 'confirmed', 'verified', 'relayed', 'completed', 'failed', 'expired'];
      if (status && !allowed.includes(status)) {
        return badRequest(res, `status must be one of: ${allowed.join(', ')}`);
      }
      const cursor = req.query.cursor !== undefined ? Number(req.query.cursor) : undefined;
      const params: unknown[] = [];
      let where = '';
      if (status) {
        where = ' WHERE status = ?';
        params.push(status);
      }
      if (cursor !== undefined && Number.isFinite(cursor)) {
        where += where ? ' AND updated_at < ?' : ' WHERE updated_at < ?';
        params.push(cursor);
      }
      const rows = await db.query(
        `SELECT * FROM interchain_messages${where} ORDER BY updated_at DESC LIMIT ?`,
        [...params, limit],
      );
      const last = rows[rows.length - 1] as { updated_at: number } | undefined;
      res.json({
        messages: rows,
        next_cursor: rows.length === limit && last ? String(last.updated_at) : null,
      });
    }),
  );

  router.get(
    '/interchain/:id',
    h(async (req, res) => {
      const id = req.params.id.toLowerCase().replace(/^0x/, '');
      if (!HEX64.test(id)) return badRequest(res, 'Interchain id must be 64 hex characters.');
      const rows = await db.query<Record<string, unknown>>(
        'SELECT * FROM interchain_messages WHERE intent_id = ?',
        [id],
      );
      if (rows.length === 0) return notFound(res, `Interchain message ${id} not found.`);
      const events = await db.query('SELECT * FROM contract_events WHERE intent_id = ? ORDER BY block_number ASC', [id]);
      res.json({ message: rows[0], events });
    }),
  );

  // ── Contracts ──────────────────────────────────────────────────────────────
  router.get(
    '/contracts',
    h(async (_req, res) => {
      const observed = await db.query<{ contract: string; events: number; last_block: number | null }>(
        `SELECT contract, COUNT(*) as events, MAX(block_number) as last_block
         FROM contract_events GROUP BY contract`,
      );
      res.json({
        contracts: [
          {
            name: 'BleepFulfill',
            purpose: 'BLEEP Connect fulfillment relay on Ethereum Sepolia',
            network: 'ethereum-sepolia',
            chain_id: config.sepolia.chainId,
            address: config.sepolia.contract || observed[0]?.contract || null,
            source: config.sepolia.contract ? 'configured' : observed.length ? 'observed' : 'unset',
            events: ['IntentFulfilled(bytes32 indexed intentId, address indexed recipient, uint256 amount, uint256 deadline, uint256 timestamp)',
              'EmergencyWithdraw(address indexed owner, uint256 amount)'],
          },
        ],
        observed: observed.map((o) => ({ address: o.contract, event_count: o.events, last_block: o.last_block })),
        note: 'Deployment addresses and ABIs are supplied from the verified BLEEP Connect deployment (PRD §6.2).',
      });
    }),
  );

  // ── Search ─────────────────────────────────────────────────────────────────
  router.get(
    '/search',
    h(async (req, res) => {
      const q = String(req.query.q ?? '').trim();
      if (!q) return badRequest(res, 'Query parameter q is required.');
      const lower = q.toLowerCase();

      const result: Record<string, unknown> = { query: q, type: 'unknown', found: false };

      if (/^\d+$/.test(q)) {
        const block = await db.query('SELECT height FROM blocks WHERE height = ?', [Number(q)]);
        result.type = 'block';
        result.found = block.length > 0;
        result.target = `/blocks/${q}`;
      } else if (BLEEP_ADDR.test(q)) {
        result.type = 'address';
        result.found = true;
        result.target = `/address/${q}`;
      } else if (ETH_ADDR.test(q)) {
        const event = await db.query('SELECT tx_hash FROM contract_events WHERE LOWER(tx_hash) = ?', [lower]);
        const account = await db.query('SELECT address FROM accounts WHERE LOWER(address) = ?', [lower]);
        result.type = event.length ? 'sepolia_tx' : account.length ? 'address' : 'address';
        result.found = event.length > 0 || account.length > 0;
        result.target = event.length ? `/transactions/${event[0].tx_hash}` : `/address/${q}`;
      } else if (HEX64.test(q)) {
        // Distinguish tx hash / block hash / intent id / sepolia tx hash.
        const tx = await db.query('SELECT hash FROM transactions WHERE LOWER(hash) = ?', [lower]);
        const blockByHash = await db.query('SELECT height FROM blocks WHERE LOWER(hash) = ?', [lower]);
        const intent = await db.query('SELECT intent_id FROM interchain_messages WHERE LOWER(intent_id) = ?', [lower]);
        const eventTx = await db.query('SELECT tx_hash FROM contract_events WHERE LOWER(tx_hash) = ?', [lower]);
        if (tx.length) {
          result.type = 'transaction';
          result.found = true;
          result.target = `/transactions/${lower}`;
        } else if (intent.length) {
          result.type = 'interchain';
          result.found = true;
          result.target = `/interchain/${lower}`;
        } else if (blockByHash.length) {
          result.type = 'block';
          result.found = true;
          result.target = `/blocks/${blockByHash[0].height}`;
        } else if (eventTx.length) {
          result.type = 'sepolia_tx';
          result.found = true;
          result.target = `/transactions/${eventTx[0].tx_hash}`;
        } else {
          result.type = 'hash';
          result.found = false;
        }
      } else {
        result.type = 'unknown';
      }
      res.json(result);
    }),
  );

  // ── Ops / health (autonomous operations view) ──────────────────────────────
  router.get(
    '/health',
    h(async (_req, res) => {
      const states = await db.query('SELECT * FROM indexer_state ORDER BY name ASC');
      const tip = await db.query<{ h: number | null }>('SELECT MAX(height) as h FROM blocks');
      res.json({
        status: states.every((s) => (s as { consecutive_failures: number }).consecutive_failures < 5) ? 'ok' : 'degraded',
        db: db.dialect,
        upstream: { bleep: config.bleep.mode, sepolia: config.sepolia.mode },
        latest_indexed_height: tip[0]?.h ?? 0,
        indexers: states,
        uptime_secs: Math.floor(process.uptime()),
      });
    }),
  );

  // ── Live stream ────────────────────────────────────────────────────────────
  router.get('/stream', (req: Request, res: Response) => {
    feed.attach(res);
    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(ping);
      }
    }, 15_000);
    ping.unref?.();
    res.on('close', () => clearInterval(ping));
  });

  // ── 404 + errors ───────────────────────────────────────────────────────────
  router.use((req: Request, res: Response) => {
    notFound(res, `Unknown API route ${req.method} ${req.path}`);
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const msg = err instanceof Error ? err.message : String(err);
    const status = /not found/i.test(msg) ? 404 : 500;
    if (status === 500) {
      process.stderr.write(
        JSON.stringify({ ts: new Date().toISOString(), level: 'error', component: 'api', msg: 'request failed', err: msg }) + '\n',
      );
    }
    res.status(status).json({ error: { code: status === 404 ? 'not_found' : 'internal', message: msg } });
  });

  return router;
}
