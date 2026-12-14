import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Stripe from 'stripe';
import { localDatabase } from '../scripts/local-postgres.js';
import { readSql, setup } from '../src/database.js';
import { createApp } from '../src/app.js';
import { stripeTestMode } from '../src/stripe.js';

let db, folder, shop, pool;
const servers = [];
async function listen(options) {
  const server = createApp(pool, options).listen(0, '127.0.0.1');
  servers.push(server);
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port + '/api/';
}

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'rva-shop-'));
  db = await localDatabase(folder, 55439);
  pool = db.pool;
  shop = await listen({ showReports: true });
});

after(async () => {
  for (const server of servers) await new Promise(resolve => server.close(resolve));
  if (db) await db.stop();
  if (folder) await rm(folder, { recursive: true, force: true });
});

const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const stock = async sku => (await one('SELECT stock FROM catalog WHERE sku=$1', [sku])).stock;
const line = (sku, quantity = 1) => ({ sku, quantity });
function order(items, extra = {}, url = shop) {
  return fetch(url + 'orders', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Alex Example', email: 'alex@example.com', items, ...extra })
  });
}

test('a second setup preserves the catalog, receipts and totals', async () => {
  await setup(pool);
  assert.equal((await fetch(shop + 'health')).status, 200);
  const data = await (await fetch(shop + 'products')).json();
  assert.equal(data.mode, 'demo');
  assert.equal(data.variants.length, 24);
  assert.equal(new Set(data.variants.map(v => v.product_code)).size, 6);
  assert.equal((await one('SELECT sum(total_cents) AS cents FROM order_totals')).cents, '29400');
  const reports = await pool.query(await readSql('queries.sql'));
  assert.equal(reports[1].rows.length, 2);
  assert.equal(reports[2].rows.length, 6);
  assert.equal(reports[3].rows.length, 1);
  assert.equal(reports.at(-1).command, 'ROLLBACK');
  assert.equal((await one('SELECT count(*) FROM categories')).count, '3');
});

test('foreign keys, stock checks and unique variant pairs are enforced by PostgreSQL', async () => {
  await assert.rejects(pool.query("INSERT INTO orders(customer_id, status) VALUES (-1, 'demo')"), { code: '23503' });
  await assert.rejects(pool.query("UPDATE product_variants SET stock=-1 WHERE sku='city-8x12'"), { code: '23514' });
  await assert.rejects(pool.query(`
    INSERT INTO product_variants(sku, product_code, size_id, price_cents)
    SELECT 'copy', product_code, size_id, price_cents FROM product_variants LIMIT 1`), { code: '23505' });
});

test('checkout uses database prices, saves two lines and keeps historical totals', async () => {
  const item = { ...line('james-8x12', 2), price_cents: 1 };
  const response = await order([line('golden-hour-12x18'), item], { email: ' SAM@example.com ' });
  assert.equal(response.status, 201);
  const receipt = await response.json();
  assert.equal(receipt.total_cents, 21900);
  assert.equal(receipt.status, 'demo');
  assert.equal(await stock('james-8x12'), 5);
  await pool.query("UPDATE product_variants SET price_cents=8500 WHERE sku='james-8x12'");
  const row = await one('SELECT * FROM order_totals WHERE order_id=$1', [receipt.order_id]);
  assert.equal(row.total_cents, '21900');
  assert.equal(row.units, '3');
  assert.equal((await one('SELECT count(*) FROM customers')).count, '2');
  const log = await (await fetch(shop + 'demo/orders')).json();
  assert.equal(log[0].order_id, receipt.order_id);
  assert.ok(!JSON.stringify(log).includes('@'));
});

test('empty, duplicate and invalid items, stale totals and sold-out sizes are rejected', async () => {
  const print = line('city-8x12');
  for (const items of [[], [null], [print, print], [line(print.sku, -1)], [line(print.sku, 1.5)]]) {
    assert.equal((await order(items)).status, 400);
  }
  assert.equal((await order([print], { email: 'bad' })).status, 400);
  assert.equal((await order([print], { expectedCents: 1 })).status, 409);
  assert.equal((await order([line('unknown')])).status, 409);
  assert.equal((await order([line('city-20x30')])).status, 409);
  assert.equal(await stock(print.sku), 5);
});

test('two concurrent orders for the final copy cannot both succeed', async () => {
  const sku = 'after-dark-20x30';
  const buyers = ['first', 'second'].map(name => order([line(sku)], { email: name + '@example.com' }));
  const results = await Promise.all(buyers);
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
  assert.equal(await stock(sku), 0);
  assert.equal((await one('SELECT count(*) FROM order_items WHERE sku=$1', [sku])).count, '1');
});

test('an inventory change during checkout rolls back every write and cancels the unused session', async () => {
  let expired;
  const url = await listen({ payments: {
    async create() {
      // Another checkout takes the second item after pricing but before the transaction.
      await pool.query("UPDATE product_variants SET stock=0 WHERE sku='james-12x18'");
      return { id: 'cs_test_race' };
    },
    async expire(id) { expired = id; }
  } });
  const old = await stock('city-8x12');
  const result = await order([line('city-8x12'), line('james-12x18')], { email: 'race@example.com' }, url);
  assert.equal(result.status, 409);
  assert.equal(expired, 'cs_test_race');
  assert.equal(await stock('city-8x12'), old);
  assert.equal(await one("SELECT * FROM customers WHERE email='race@example.com'"), undefined);
  assert.equal(await one("SELECT * FROM orders WHERE stripe_session_id='cs_test_race'"), undefined);
});

test('live or incomplete payment settings cannot start Stripe', () => {
  assert.equal(stripeTestMode({}), null);
  assert.throws(() => stripeTestMode({ STRIPE_SECRET_KEY: 'sk_live_invalid' }));
  assert.throws(() => stripeTestMode({ STRIPE_SECRET_KEY: 'sk_test_incomplete' }));
});

// Stub the remote session call only. Use Stripe's real SDK to sign and verify raw HTTP bodies.
const secret = 'whsec_' + randomBytes(20).toString('hex');
async function testCheckout(id) {
  const payments = stripeTestMode({
    STRIPE_SECRET_KEY: 'sk_test_offline', STRIPE_WEBHOOK_SECRET: secret,
    APP_ORIGIN: 'http://127.0.0.1:3000'
  });
  payments.create = async () => ({ id, url: 'https://example.com/test-checkout' });
  const url = await listen({ payments });
  const result = await order([line('autumn-8x12')], {}, url);
  assert.equal(result.status, 201);
  assert.equal((await result.json()).status, 'pending');
  return async (type, override = {}, valid = true) => {
    const object = { id, currency: 'usd', payment_status: 'paid', amount_total: 6500, ...override };
    const payload = JSON.stringify({ type: 'checkout.session.' + type, livemode: false, data: { object } });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret });
    return fetch(url + 'stripe/webhook', {
      method: 'POST', body: payload,
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': valid ? signature : 'bad' }
    });
  };
}

test('Stripe requires a valid signature, matching amount and paid status, then ignores duplicates', async () => {
  const old = await stock('autumn-8x12');
  const send = await testCheckout('cs_test_success');
  const status = async () => (await one("SELECT status FROM orders WHERE stripe_session_id='cs_test_success'")).status;
  assert.equal((await send('completed', {}, false)).status, 400);
  assert.equal((await send('completed', { amount_total: 1 })).status, 400);
  assert.equal((await send('completed', { payment_status: 'unpaid' })).status, 200);
  assert.equal(await status(), 'pending');
  assert.equal((await send('completed')).status, 200);
  await send('completed');
  await send('expired');
  assert.equal(await status(), 'paid');
  assert.equal(await stock('autumn-8x12'), old - 1);
});

test('duplicate expiry webhooks release reserved stock only once', async () => {
  const old = await stock('autumn-8x12');
  const send = await testCheckout('cs_test_expired');
  assert.equal(await stock('autumn-8x12'), old - 1);
  const responses = await Promise.all([send('expired'), send('expired')]);
  assert.ok(responses.every(r => r.status === 200));
  assert.equal(await stock('autumn-8x12'), old);
  assert.equal((await one("SELECT status FROM orders WHERE stripe_session_id='cs_test_expired'")).status, 'expired');
});
