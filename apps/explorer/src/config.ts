/**
 * Central configuration. Every runtime value comes from the environment so the
 * same build runs in local demo mode and on AWS without code changes.
 */
import path from 'node:path';

function str(name: string, fallback = ''): string {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v.trim();
}

function int(name: string, fallback: number): number {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  return v === '1' || v.toLowerCase() === 'true';
}

/**
 * `auto` picks live only when the operator explicitly configured an upstream
 * URL; otherwise the bundled simulator / fixture feed is used so the whole
 * stack runs with zero configuration (autonomous demo mode).
 */
function resolveModes(): {
  bleepMode: 'live' | 'sim';
  bleepUrl: string;
  sepoliaMode: 'live' | 'fixture';
  sepoliaUrl: string;
} {
  const simUrl = `http://127.0.0.1:${int('SIM_PORT', 8546)}`;
  const explicitBleep = str('BLEEP_RPC_URL', '');
  const explicitSepolia = str('SEPOLIA_RPC_URL', '');
  const forcedBleep = str('BLEEP_UPSTREAM_MODE', 'auto').toLowerCase();
  const forcedSepolia = str('SEPOLIA_UPSTREAM_MODE', 'auto').toLowerCase();

  const bleepMode: 'live' | 'sim' =
    forcedBleep === 'sim' || forcedBleep === 'fixture'
      ? 'sim'
      : forcedBleep === 'live' || explicitBleep
        ? 'live'
        : 'sim';
  const sepoliaMode: 'live' | 'fixture' =
    forcedSepolia === 'fixture' || forcedSepolia === 'sim'
      ? 'fixture'
      : forcedSepolia === 'live' || explicitSepolia
        ? 'live'
        : 'fixture';

  return {
    bleepMode,
    bleepUrl: bleepMode === 'live' ? explicitBleep || simUrl : simUrl,
    sepoliaMode,
    // Fixture mode replays events through the identical JSON-RPC client path,
    // fed by the simulator's eth surface.
    sepoliaUrl: sepoliaMode === 'live' ? explicitSepolia || '' : simUrl,
  };
}

const upstream = resolveModes();
const bleepRpcUrl = upstream.bleepUrl;
const sepoliaRpcUrl = upstream.sepoliaUrl;

export const config = {
  network: {
    name: str('BLEEP_NETWORK_NAME', 'BLEEP Genesis Testnet'),
    chainId: str('BLEEP_CHAIN_ID', 'BLEEP-PreTestnet-001'),
    // Token economics (bleep-economics MAX_SUPPLY = 200,000,000 BLEEP).
    token: {
      symbol: 'BLEEP',
      name: 'BLEEP',
      decimals: 8,
      maxSupplyMicro: '20000000000000000', // 200_000_000 * 1e8
    },
  },
  bleep: {
    url: bleepRpcUrl,
    mode: upstream.bleepMode,
    timeoutMs: int('BLEEP_RPC_TIMEOUT_MS', 10_000),
  },
  sepolia: {
    url: sepoliaRpcUrl,
    mode: upstream.sepoliaMode,
    chainId: int('SEPOLIA_CHAIN_ID', 11155111),
    contract: str('BLEEP_CONNECT_CONTRACT', ''),
    confirmations: int('SEPOLIA_CONFIRMATIONS', 6),
    timeoutMs: int('SEPOLIA_RPC_TIMEOUT_MS', 15_000),
  },
  db: {
    url: str('DATABASE_URL', ''),
    file: str('DATABASE_FILE', path.join(process.cwd(), 'data', 'bleepscan.sqlite')),
  },
  api: {
    host: str('API_HOST', '0.0.0.0'),
    port: int('API_PORT', 4010),
    rateLimitPerMin: int('API_RATE_LIMIT', 300),
    // Trust proxy hop so rate limiting sees real client IPs behind a load balancer.
    trustProxy: bool('API_TRUST_PROXY', true),
  },
  sim: {
    host: str('SIM_HOST', '0.0.0.0'),
    port: int('SIM_PORT', 8546),
    blockIntervalMs: int('SIM_BLOCK_INTERVAL_MS', 1000),
  },
  indexer: {
    pollMs: int('INDEXER_POLL_MS', 1000),
    // The node clamps `limit` to 100 on GET /rpc/explorer/blocks — a larger
    // window would silently drop its oldest half and record false history gaps.
    batchBlocks: Math.min(int('INDEXER_BATCH_BLOCKS', 100), 100),
    fetchReceipts: bool('INDEXER_FETCH_RECEIPTS', true),
    reconcileEveryTicks: int('INDEXER_RECONCILE_EVERY', 30),
    sepoliaPollMs: int('SEPOLIA_POLL_MS', 2000),
    correlatorPollMs: int('CORRELATOR_POLL_MS', 2000),
  },
  web: {
    port: int('WEB_PORT', 3000),
  },
  dataDir: str('DATA_DIR', path.join(process.cwd(), 'data')),
} as const;

export type Config = typeof config;
