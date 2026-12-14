import { localDatabase } from './local-postgres.js';
import { createApp } from '../src/app.js';

const port = Number(process.env.PORT || 3000);
const pgPort = Number(process.env.DEMO_PG_PORT || 55432);
console.log('Starting the local PostgreSQL database…');
const db = await localDatabase('.local', pgPort);
const app = createApp(db.pool, { showReports: true });

app.listen(port, '127.0.0.1', async error => {
  if (error) {
    await db.stop();
    throw error;
  }
  console.log(`Diamond Drones RVA   http://127.0.0.1:${port}/`);
  console.log(`PostgreSQL on port ${pgPort}. Run npm run db:report in another terminal.`);
  console.log('Demo orders only. Press Ctrl+C to stop the shop and the database.');
});
