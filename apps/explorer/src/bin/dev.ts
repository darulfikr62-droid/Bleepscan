/**
 * All-in-one development runner: simulator (optional) + all indexers in one
 * process. Production runs the workers as separate processes/containers
 * (docs/DEPLOYMENT_AWS.md).
 */
import { config } from '../config.js';
import { getDb } from '../db/index.js';
import { bleepClient } from '../clients/bleep.js';
import { ethClient } from '../clients/eth.js';
import { BleepIndexer } from '../indexer/bleep.js';
import { SepoliaIndexer } from '../indexer/sepolia.js';
import { Correlator } from '../indexer/correlator.js';
import { supervise } from '../indexer/state.js';
import { startSim } from '../sim/server.js';

const db = getDb();

let sim: { close: () => Promise<void> } | null = null;
if (config.bleep.mode === 'sim' || config.sepolia.mode === 'fixture') {
  sim = startSim();
}

const stops = [
  supervise('bleep-indexer', db, 'bleep-indexer', () => new BleepIndexer(db, bleepClient).tick(), {
    intervalMs: config.indexer.pollMs,
  }),
  supervise('sepolia-indexer', db, 'sepolia-indexer', () => new SepoliaIndexer(db, ethClient).tick(), {
    intervalMs: config.indexer.sepoliaPollMs,
  }),
  supervise('correlator', db, 'correlator', () => new Correlator(db, bleepClient, ethClient).tick(), {
    intervalMs: config.indexer.correlatorPollMs,
  }),
];

process.stdout.write(
  JSON.stringify({
    ts: new Date().toISOString(),
    level: 'info',
    component: 'dev',
    msg: 'stack started',
    sim: sim !== null,
    bleep_mode: config.bleep.mode,
    sepolia_mode: config.sepolia.mode,
  }) + '\n',
);

const shutdown = async () => {
  for (const s of stops) s.stop();
  if (sim) await sim.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
