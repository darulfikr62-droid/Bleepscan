/**
 * Simulator HTTP server: serves the audited bleep-rpc REST surface and an
 * Ethereum JSON-RPC surface from one process. Read-only; tx submission and
 * admin routes intentionally return 404 (BLEEPSCAN never needs them).
 */
import express from 'express';
import { config } from '../config.js';
import { logger } from '../log.js';
import { SimChain } from './chain.js';

const log = logger('sim');

export function createSimApp(chain: SimChain = new SimChain()): express.Express {
  const app = express();
  app.disable('x-powered-by');

  // ── BLEEP REST surface ──────────────────────────────────────────────────────
  app.get('/rpc/health', (_req, res) => res.json(chain.health()));
  app.get('/rpc/telemetry', (_req, res) =>
    res.json({
      blocks_produced: chain.listBlocks(1).latest_height,
      transactions_processed: 0,
      uptime_secs: Math.floor((Date.now() - chain.startedAt) / 1000),
    }),
  );

  app.get('/rpc/explorer/blocks', (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit ?? 10) || 10, 1), 100);
    const before = req.query.before !== undefined ? Number(req.query.before) : undefined;
    res.json(chain.listBlocks(limit, Number.isFinite(before) ? before : undefined));
  });

  app.get('/rpc/explorer/block/:id', (req, res) => {
    const result = chain.getBlock(req.params.id);
    if (!result) return res.status(404).json({ error: `Block '${req.params.id}' not found.` });
    res.json(result);
  });

  app.get('/rpc/explorer/transactions', (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit ?? 20) || 20, 1), 100);
    const address = typeof req.query.address === 'string' ? req.query.address : undefined;
    res.json({ transactions: chain.listTransactions(limit, address) });
  });

  app.get('/rpc/explorer/transaction/:hash', (req, res) => {
    const tx = chain.getTransaction(req.params.hash);
    if (!tx) return res.status(404).json({ error: `Transaction '${req.params.hash}' not found.` });
    res.json(tx);
  });

  app.get('/rpc/tx/receipt/:hash', (req, res) => {
    const receipt = chain.getReceipt(req.params.hash);
    if (!receipt) return res.status(404).json({ error: `Finalized transaction '${req.params.hash}' not found.` });
    res.json(receipt);
  });

  app.get('/rpc/explorer/address/:address', (req, res) => res.json(chain.getAddress(req.params.address)));
  app.get('/rpc/state/:address', (req, res) => {
    const info = chain.getAddress(req.params.address) as { balance: string; nonce: number };
    res.json({ address: req.params.address, balance: info.balance, nonce: info.nonce });
  });

  app.get('/rpc/explorer/validators', (_req, res) => res.json(chain.getValidators()));
  app.get('/rpc/validator/list', (_req, res) => res.json(chain.getValidators()));
  app.get('/rpc/economics/supply', (_req, res) => res.json(chain.getSupply()));
  app.get('/rpc/economics/fee', (_req, res) => res.json({ base_fee: '1000' }));

  app.get('/rpc/connect/intents/pending', (_req, res) => {
    const intents = chain.pendingIntents().map((i) => ({
      intent_id: i.intent_id,
      source_chain: i.source_chain,
      dest_chain: i.dest_chain,
      source_amount: i.source_amount,
      min_dest_amount: i.min_dest_amount,
      sender_address: i.sender_address,
      recipient_address: i.recipient_address,
      max_solver_reward_bps: i.max_solver_reward_bps,
      expires_at: i.expires_at,
      created_at: i.created_at,
      nonce: i.nonce,
    }));
    res.json({ intents, count: intents.length });
  });

  app.get('/rpc/connect/intent/:id', (req, res) => {
    const intent = chain.getIntent(req.params.id);
    if (!intent) return res.status(404).json({ error: 'Intent not found' });
    res.json({ intent_id: intent.intent_id, status: intent.stage, detail: intent.detail });
  });

  // ── Transaction submission (mirrors bleep-rpc POST /rpc/tx contract) ────────
  // 202 {tx_id, status:"accepted_durable"} · 422 validation · 400 replay window.
  // The real node additionally verifies SPHINCS+ signatures and requires an
  // auth session; the sim validates structure/nonce/balance and admits the tx
  // into a pool that lands in the next block.
  app.post('/rpc/tx', express.json({ limit: '64kb' }), (req, res) => {
    const out = chain.submitTx(req.body);
    res.status(out.http).json({ tx_id: out.tx_id, status: out.status });
  });

  // Testnet faucet — mirrors the node's POST /faucet/{address} and
  // GET /faucet/status (same shapes, cooldowns, and status codes).
  // x-forwarded-for (set by the explorer proxy) preserves the client IP key.
  app.post('/faucet/:address', (req, res) => {
    const xff = req.headers['x-forwarded-for'];
    const clientIp = (typeof xff === 'string' && xff.split(',')[0].trim()) || req.ip || 'unknown';
    const out = chain.dripFaucet(String(req.params.address ?? ''), clientIp);
    res.status(out.http).json(out.body);
  });

  app.get('/faucet/status', (_req, res) => {
    res.json(chain.faucetStatus());
  });

  // Admin/auth surfaces stay absent — the explorer must never proxy them (PRD §11).
  app.post(['/rpc/auth/login', '/rpc/validator/stake', '/rpc/validator/evidence'], (_req, res) => {
    res.status(404).json({ error: 'Not part of the read-only explorer surface' });
  });

  // ── Sepolia JSON-RPC surface ────────────────────────────────────────────────
  app.post('/', express.json({ limit: '1mb' }), (req, res) => {
    const { id, method, params } = req.body ?? {};
    try {
      let result: unknown;
      switch (method) {
        case 'eth_chainId':
          result = chain.ethChainId();
          break;
        case 'net_version':
          result = String(config.sepolia.chainId);
          break;
        case 'eth_blockNumber':
          result = chain.ethBlockNumber();
          break;
        case 'eth_getBlockByNumber':
          result = chain.ethGetBlockByNumber(String(params?.[0] ?? '0x0'));
          break;
        case 'eth_getLogs':
          result = chain.ethGetLogs(params?.[0] ?? {});
          break;
        case 'eth_getTransactionReceipt':
          result = chain.ethGetTransactionReceipt(String(params?.[0] ?? ''));
          break;
        case 'eth_getBalance':
          result = '0x0';
          break;
        default:
          return res.status(200).json({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method ${method} not found` } });
      }
      return res.json({ jsonrpc: '2.0', id, result });
    } catch (err) {
      return res.status(200).json({
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: err instanceof Error ? err.message : 'internal error' },
      });
    }
  });

  // ── ops ─────────────────────────────────────────────────────────────────────
  app.get('/sim/status', (_req, res) =>
    res.json({
      uptime_secs: Math.floor((Date.now() - chain.startedAt) / 1000),
      height: chain.listBlocks(1).latest_height,
      intents: chain.allIntents().length,
      contract: chain.getContractAddress(),
      faucet: chain.faucetStatus(),
      bleep_chain_id: config.network.chainId,
      sepolia_chain_id: config.sepolia.chainId,
    }),
  );

  return app;
}

export function startSim(): { chain: SimChain; close: () => Promise<void> } {
  const chain = new SimChain();
  const app = createSimApp(chain);
  const timer = setInterval(() => {
    try {
      chain.tick();
    } catch (err) {
      log.error('tick failed', { err: String(err) });
    }
  }, config.sim.blockIntervalMs);
  timer.unref?.();

  const server = app.listen(config.sim.port, config.sim.host, () => {
    log.info('simulator listening', {
      url: `http://${config.sim.host}:${config.sim.port}`,
      block_interval_ms: config.sim.blockIntervalMs,
      contract: chain.getContractAddress(),
    });
  });

  return {
    chain,
    close: () =>
      new Promise((resolve) => {
        clearInterval(timer);
        server.close(() => resolve());
      }),
  };
}
