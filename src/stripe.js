import Stripe from 'stripe';
import { ShopError } from './orders.js';

export function stripeTestMode(env) {
  const { STRIPE_SECRET_KEY: key, STRIPE_WEBHOOK_SECRET: secret, APP_ORIGIN: origin } = env;
  if (!key && !secret) return null;
  if (!key?.startsWith('sk_test_') || !secret?.startsWith('whsec_') || !origin) {
    throw new Error('Set a Stripe test key, webhook signing secret and APP_ORIGIN together. Live keys are disabled.');
  }
  const base = new URL(origin);
  if (base.protocol !== 'https:' &&
      !(base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname))) {
    throw new Error('APP_ORIGIN must be HTTPS or local HTTP.');
  }
  const stripe = new Stripe(key, { timeout: 10000, maxNetworkRetries: 1 });
  return {
    async create(items, email) {
      try {
        return await stripe.checkout.sessions.create({
          mode: 'payment',
          payment_method_types: ['card'],
          customer_email: email,
          success_url: base.origin + '/?checkout=returned',
          cancel_url: base.origin + '/?checkout=cancelled',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          line_items: items.map(i => ({
            price_data: {
              currency: 'usd',
              unit_amount: i.price_cents,
              product_data: { name: `${i.title} · ${i.short_in} × ${i.long_in} in` }
            },
            quantity: i.quantity
          }))
        });
      } catch {
        throw new ShopError(502, 'Stripe test checkout is unavailable. No order was saved.');
      }
    },
    expire: id => stripe.checkout.sessions.expire(id),
    verify(raw, signature) {
      try {
        return stripe.webhooks.constructEvent(raw, signature, secret);
      } catch {
        throw new ShopError(400, 'Invalid Stripe webhook signature.');
      }
    }
  };
}
