import express from 'express';
import { fileURLToPath } from 'node:url';
import { placeOrder, settleOrder, ShopError } from './orders.js';

export function createApp(pool, { payments = null, showReports = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    res.set('X-Content-Type-Options', 'nosniff');
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  });

  // Stripe signatures cover the original bytes, before JSON parsing.
  if (payments) {
    app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
      const event = payments.verify(req.body, req.get('stripe-signature'));
      await settleOrder(pool, event);
      res.sendStatus(200);
    });
  }

  app.get('/api/health', async (req, res) => {
    await pool.query('SELECT 1 FROM catalog LIMIT 1');
    res.json({ database: 'connected' });
  });

  app.get('/api/products', async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM catalog ORDER BY title, short_in');
    res.json({ variants: rows, mode: payments ? 'stripe-test' : 'demo', showReports });
  });

  app.post('/api/orders', express.json({ limit: '12kb' }), async (req, res) => {
    const order = await placeOrder(pool, req.body, payments);
    res.status(201).json(order);
  });

  // Only the isolated classroom demo exposes this report. No names or emails.
  if (showReports) {
    app.get('/api/demo/orders', async (req, res) => {
      const { rows } = await pool.query(`
        SELECT t.order_id, t.units, t.total_cents, t.created_at,
               string_agg(p.title || ' (' || s.short_in || '×' || s.long_in || ') × ' || i.quantity,
                          ', ' ORDER BY i.sku) AS items
        FROM order_totals t
        JOIN order_items i USING (order_id)
        JOIN product_variants v USING (sku)
        JOIN products p USING (product_code)
        JOIN print_sizes s USING (size_id)
        WHERE t.status = 'demo'
        GROUP BY t.order_id, t.units, t.total_cents, t.created_at
        ORDER BY t.order_id DESC LIMIT 20`);
      res.json(rows);
    });
  }

  app.use(express.static(fileURLToPath(new URL('../public/', import.meta.url))));
  app.use((req, res) => res.status(404).json({ error: 'Page not found.' }));
  app.use((err, req, res, next) => {
    if (err instanceof ShopError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
      return res.status(err.status).json({ error: 'Invalid JSON or request too large.' });
    }
    console.error('Request failed', err.code || err.name);
    res.status(500).json({ error: 'Unable to complete the request.' });
  });
  return app;
}
