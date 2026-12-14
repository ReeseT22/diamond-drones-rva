import { createApp } from './app.js';
import { connect } from './database.js';
import { stripeTestMode } from './stripe.js';

const payments = stripeTestMode(process.env);
const pool = connect(process.env.DATABASE_URL);
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';

await pool.query('SELECT 1 FROM catalog LIMIT 1');
createApp(pool, { payments }).listen(port, host, error => {
  if (error) throw error;
  console.log(`Print shop on http://${host}:${port} (${payments ? 'Stripe test' : 'simulated orders'})`);
});
