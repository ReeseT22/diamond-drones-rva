import { transaction } from './database.js';

export class ShopError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function readOrder(body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!name || name.length > 100 || name.includes('\0') ||
      email.length > 254 || !/^[^\s@\0]+@[^\s@\0]+\.[^\s@\0]+$/.test(email)) {
    throw new ShopError(400, 'Enter a name and a valid email address.');
  }

  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 24) {
    throw new ShopError(400, 'Choose between 1 and 24 different prints or sizes.');
  }
  const quantities = new Map();
  for (const item of body.items) {
    if (typeof item?.sku !== 'string' || !/^[a-z0-9-]{1,60}$/.test(item.sku) ||
        quantities.has(item.sku) || !Number.isInteger(item.quantity) ||
        item.quantity < 1 || item.quantity > 10) {
      throw new ShopError(400, 'Use one line per SKU with a quantity from 1 to 10.');
    }
    quantities.set(item.sku, item.quantity);
  }
  return { name, email, quantities };
}

export async function placeOrder(pool, body, payments) {
  const { name, email, quantities } = readOrder(body);
  // Look up prices on the server. The browser only chooses SKUs and quantities.
  const { rows } = await pool.query(
    'SELECT * FROM catalog WHERE sku = ANY($1::text[]) ORDER BY sku',
    [[...quantities.keys()]]
  );
  const items = rows.map(row => ({ ...row, quantity: quantities.get(row.sku) }));
  if (items.length !== quantities.size || items.some(i => i.stock < i.quantity)) {
    throw new ShopError(409, 'A print is unavailable in that quantity. Refresh the collection.');
  }
  const total = items.reduce((sum, i) => sum + i.price_cents * i.quantity, 0);
  if (body.expectedCents !== undefined && body.expectedCents !== total) {
    throw new ShopError(409, 'The price changed. Refresh the collection before ordering.');
  }

  // Keep the network call outside the transaction. Only return the URL after commit.
  const session = payments ? await payments.create(items, email) : null;
  try {
    return await transaction(pool, async client => {
      await client.query(
        'INSERT INTO customers (full_name, email) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING',
        [name, email]
      );
      const { rows: [order] } = await client.query(`
        INSERT INTO orders (customer_id, status, stripe_session_id)
        SELECT customer_id, $2, $3 FROM customers WHERE email = $1
        RETURNING order_id, status`,
        [email, session ? 'pending' : 'demo', session?.id ?? null]
      );

      // Lock in SKU order. PostgreSQL rechecks the conditions after a concurrent update.
      for (const item of items) {
        const updated = await client.query(`
          UPDATE product_variants v SET stock = stock - $2
          FROM products p
          WHERE v.sku = $1 AND v.stock >= $2 AND v.price_cents = $3
            AND p.product_code = v.product_code AND p.active`,
          [item.sku, item.quantity, item.price_cents]
        );
        if (!updated.rowCount) {
          throw new ShopError(409, 'Stock or price changed. Refresh the collection and try again.');
        }
        await client.query(`
          INSERT INTO order_items (order_id, sku, quantity, unit_price_cents)
          VALUES ($1, $2, $3, $4)`,
          [order.order_id, item.sku, item.quantity, item.price_cents]
        );
      }
      return { ...order, total_cents: total, checkout_url: session?.url };
    });
  } catch (error) {
    if (session) await payments.expire(session.id).catch(() => console.error('Checkout cleanup failed.'));
    throw error;
  }
}

// A verified event can transition a pending Stripe order exactly once.
export async function settleOrder(pool, event) {
  const session = event.data.object;
  const paid = event.type === 'checkout.session.completed' && session.payment_status === 'paid';
  const expired = event.type === 'checkout.session.expired';
  if (event.livemode !== false || (!paid && !expired)) return;

  await transaction(pool, async client => {
    const { rows: [order] } = await client.query(`
      SELECT o.order_id, t.total_cents FROM orders o
      JOIN order_totals t USING (order_id)
      WHERE o.stripe_session_id = $1 AND o.status = 'pending'
      FOR UPDATE OF o`, [session.id]);
    if (!order) return; // Already handled or belongs to another application.
    if (paid && (session.currency !== 'usd' || session.amount_total !== Number(order.total_cents))) {
      throw new ShopError(400, 'Payment does not match the order.');
    }
    if (expired) {
      const { rows } = await client.query(
        'SELECT sku, quantity FROM order_items WHERE order_id = $1 ORDER BY sku', [order.order_id]);
      for (const line of rows) {
        await client.query('UPDATE product_variants SET stock = stock + $2 WHERE sku = $1',
          [line.sku, line.quantity]);
      }
    }
    await client.query('UPDATE orders SET status = $2 WHERE order_id = $1',
      [order.order_id, paid ? 'paid' : 'expired']);
  });
}
