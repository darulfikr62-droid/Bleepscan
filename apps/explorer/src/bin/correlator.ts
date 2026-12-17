/** Interchain correlation worker process: `npm run correlator` */
import { config } from '../config.js';
import { getDb } from '../db/index.js';
import { bleepClient } from '../clients/bleep.js';
import { ethClient } from '../clients/eth.js';
import { Correlator } from '../indexer/correlator.js';
import { supervise } from '../indexer/state.js';

const db = getDb();
const correlator = new Correlator(db, bleepClient, ethClient);

const handle = supervise('correlator', db, 'correlator', () => correlator.tick(), {
  intervalMs: config.indexer.correlatorPollMs,
});

process.stdout.write(
  JSON.stringify({
    ts: new Date().toISOString(),
    level: 'info',
    component: 'correlator',
    msg: 'worker started',
  }) + '\n',
);

const shutdown = async () => {
  handle.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
