/** Ethereum Sepolia indexer worker process: `npm run sepolia-indexer` */
import { config } from '../config.js';
import { getDb } from '../db/index.js';
import { ethClient } from '../clients/eth.js';
import { SepoliaIndexer } from '../indexer/sepolia.js';
import { supervise } from '../indexer/state.js';

const db = getDb();
const indexer = new SepoliaIndexer(db, ethClient);

const handle = supervise('sepolia-indexer', db, 'sepolia-indexer', () => indexer.tick(), {
  intervalMs: config.indexer.sepoliaPollMs,
});

process.stdout.write(
  JSON.stringify({
    ts: new Date().toISOString(),
    level: 'info',
    component: 'sepolia-indexer',
    msg: 'worker started',
    upstream: ethClient.endpoint,
    mode: config.sepolia.mode,
    confirmations: config.sepolia.confirmations,
  }) + '\n',
);

const shutdown = async () => {
  handle.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
