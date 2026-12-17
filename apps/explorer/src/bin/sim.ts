/** Standalone simulator process: `npm run sim` */
import { startSim } from '../sim/server.js';

const sim = startSim();

const shutdown = async () => {
  await sim.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
