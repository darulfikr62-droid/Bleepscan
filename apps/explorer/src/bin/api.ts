/** Explorer API process: `npm run api` */
import { startApi } from '../api/server.js';

const api = await startApi();

const shutdown = async () => {
  await api.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
