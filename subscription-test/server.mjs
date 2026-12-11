import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const version = 'weekly-v1';
const termsPath = '/subscription-terms-weekly-v1.html';
const key = process.env.STRIPE_TEST_SECRET_KEY;
const prices = {
  regular: process.env.STRIPE_TEST_REGULAR_PRICE_ID,
  large: process.env.STRIPE_TEST_LARGE_PRICE_ID,
};
const origin = new URL(process.env.SUBSCRIPTION_TEST_ORIGIN ?? 'http://localhost:8787').origin;
const root = new URL('../', import.meta.url);

async function stripe(path, params) {
  const response = await fetch('https://api.stripe.com/v1/' + path, {
    method: params ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + key },
    body: params,
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json();
  if (!response.ok || result.livemode !== false) throw new Error('Stripe test checkout unavailable');
  return result;
}

function reply(res, code, body, type = 'text/plain') {
  res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

async function checkout(req, res) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 2048) return reply(res, 413, 'Request too large.');
  }
  const fields = new URLSearchParams(body);
  const plan = fields.get('plan');
  if (!Object.hasOwn(prices, plan) || fields.get('terms') !== version) {
    return reply(res, 400, 'Choose a plan and agree to the weekly subscription terms.');
  }
  if (!/^(sk|rk)_test_/.test(key ?? '') || !/^price_\w+$/.test(prices[plan] ?? '')) {
    return reply(res, 503, 'Stripe test checkout is not configured.');
  }
  const acceptedAt = new Date().toISOString();
  const price = await stripe('prices/' + prices[plan]);
  if (!price.active || price.currency !== 'usd' || price.recurring?.interval !== 'month' ||
      price.recurring.interval_count !== 1 || price.unit_amount !== (plan === 'regular' ? 15900 : 18900)) {
    return reply(res, 503, 'The configured test price does not match this monthly plan.');
  }
  const params = new URLSearchParams({
    mode: 'subscription',
    'line_items[0][price]': prices[plan],
    'line_items[0][quantity]': '1',
    'phone_number_collection[enabled]': 'true',
    'shipping_address_collection[allowed_countries][0]': 'US',
    allow_promotion_codes: 'true',
    success_url: origin + '/subscription-test/accepted?session_id={CHECKOUT_SESSION_ID}',
    cancel_url: origin + '/subscription-test/?plan=' + plan,
  });
  for (const [name, value] of Object.entries({
    laundry_plan: plan,
    terms_version: version,
    terms_accepted_at: acceptedAt,
  })) {
    params.set('metadata[' + name + ']', value);
    params.set('subscription_data[metadata][' + name + ']', value);
  }
  const session = await stripe('checkout/sessions', params);
  const url = new URL(session.url);
  if (url.origin !== 'https://checkout.stripe.com') throw new Error('Invalid checkout URL');
  res.writeHead(303, { Location: url.href, 'Cache-Control': 'no-store' }).end();
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, origin);
    if (req.method === 'POST' && url.pathname === '/subscription-test/checkout') {
      if (req.headers.origin !== origin) return reply(res, 403, 'Open the test signup page first.');
      return await checkout(req, res);
    }
    if (req.method !== 'GET') return reply(res, 405, 'Method not allowed.');
    if ((url.pathname === '/subscription-test' || url.pathname === '/subscription-test/')) {
      return reply(res, 200, await readFile(new URL('subscription-test/index.html', root), 'utf8'), 'text/html');
    }
    if (url.pathname === '/subscription-test/accepted') {
      const id = url.searchParams.get('session_id') ?? '';
      if (!/^cs_test_\w+$/.test(id) || !/^(sk|rk)_test_/.test(key ?? '')) return reply(res, 400, 'Invalid test session.');
      const session = await stripe('checkout/sessions/' + id);
      const acceptedAt = new Date(session.metadata?.terms_accepted_at);
      if (session.status !== 'complete' || session.metadata?.terms_version !== version || Number.isNaN(+acceptedAt)) {
        return reply(res, 400, 'No completed test checkout was found.');
      }
      const terms = await readFile(new URL(termsPath.slice(1), root), 'utf8');
      return reply(res, 200, terms.replace('<!-- acceptance-record -->', '<p>Accepted on <time>' + acceptedAt.toISOString() + '</time> (UTC). Use your browser’s Print command to save a copy.</p>'), 'text/html');
    }
    const path = url.pathname;
    const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png' };
    if (!/^\/(?:[\w-]+\.(?:html|css|js)|subscription-test\/index\.html|assets\/[\w-]+\.(?:webp|png))$/.test(path)) return reply(res, 404, 'Not found.');
    const type = types[path.slice(path.lastIndexOf('.'))];
    const file = await readFile(new URL(path.slice(1), root)).catch(() => null);
    if (!file) return reply(res, 404, 'Not found.');
    return reply(res, 200, file, type);
  } catch {
    return reply(res, 502, 'Could not open or retrieve Stripe test checkout. Please try again.');
  }
}).listen(Number(process.env.PORT ?? 8787));
