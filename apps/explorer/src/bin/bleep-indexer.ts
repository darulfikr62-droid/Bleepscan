/** BLEEP block indexer worker process: `npm run indexer` */
import { config } from '../config.js';
import { getDb } from '../db/index.js';
import { bleepClient } from '../clients/bleep.js';
import { BleepIndexer } from '../indexer/bleep.js';
import { supervise } from '../indexer/state.js';

const db = getDb();
const indexer = new BleepIndexer(db, bleepClient);

const handle = supervise('bleep-indexer', db, 'bleep-indexer', () => indexer.tick(), {
  intervalMs: config.indexer.pollMs,
});

process.stdout.write(
  JSON.stringify({
    ts: new Date().toISOString(),
    level: 'info',
    component: 'bleep-indexer',
    msg: 'worker started',
    upstream: bleepClient.url,
    mode: config.bleep.mode,
  }) + '\n',
);

const shutdown = async () => {
  handle.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
