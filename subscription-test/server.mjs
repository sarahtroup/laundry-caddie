import { createHmac, timingSafeEqual } from 'node:crypto';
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
    'name_collection[individual][enabled]': 'true',
    'phone_number_collection[enabled]': 'true',
    'shipping_address_collection[allowed_countries][0]': 'US',
    allow_promotion_codes: 'true',
    payment_method_collection: 'if_required',
    'custom_text[submit][message]': 'Using a Laundry Caddie gift card? Enter the code above. We’ll contact you before renewal to confirm whether you want to continue.',
    success_url: origin + '/subscription-test/accepted?session_id={CHECKOUT_SESSION_ID}',
    cancel_url: origin + '/subscription-test/?plan=' + plan,
  });
  for (const [name, value] of Object.entries({
    laundry_plan: plan,
    gift_card_signup: fields.get('gift_card_signup') === 'yes' ? 'yes' : 'no',
    laundry_checkout: 'weekly-subscription',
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

function acceptedSession(session) {
  const metadata = session.metadata ?? {};
  return session.status === 'complete' && session.mode === 'subscription' &&
    metadata.laundry_checkout === 'weekly-subscription' && metadata.terms_version === version &&
    Object.hasOwn(prices, metadata.laundry_plan) && !Number.isNaN(Date.parse(metadata.terms_accepted_at));
}

async function printableTerms(session) {
  const terms = await readFile(new URL(termsPath.slice(1), root), 'utf8');
  const acceptedAt = new Date(session.metadata.terms_accepted_at).toISOString();
  return terms.replace('<!-- acceptance-record -->', '<p>Accepted on <time>' + acceptedAt +
    '</time> (UTC). Use your browser’s Print command to save a copy.</p>');
}

function validSignature(body, header, secret) {
  const values = header.split(',');
  const timestamp = values.find(value => value.startsWith('t='))?.slice(2);
  if (!/^\d+$/.test(timestamp ?? '') || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const digest = createHmac('sha256', secret).update(timestamp + '.').update(body).digest();
  return values.some(value => /^v1=[a-f0-9]{64}$/i.test(value) &&
    timingSafeEqual(digest, Buffer.from(value.slice(3), 'hex')));
}

async function notify(session) {
  const { RESEND_API_KEY, SUBSCRIPTION_TEST_FROM, SUBSCRIPTION_TEST_EMAIL_TO } = process.env;
  if (!RESEND_API_KEY || !SUBSCRIPTION_TEST_FROM || !SUBSCRIPTION_TEST_EMAIL_TO) {
    throw new Error('Test email is not configured');
  }
  const details = session.customer_details ?? {};
  const shipping = session.collected_information?.shipping_details ?? session.shipping_details;
  const address = shipping?.address ?? {};
  const pickup = [address.line1, address.line2, address.city, address.state, address.postal_code].filter(Boolean).join(', ');
  const regular = session.metadata.laundry_plan === 'regular';
  const plan = regular ? 'Regular Bag ($159/month)' : 'Large Bag ($189/month)';
  const attachment = Buffer.from(await printableTerms(session)).toString('base64');
  const giftCardSignup = session.metadata.gift_card_signup === 'yes';
  const emails = [
    ['customer', 'Your Laundry Caddie subscription', [
      'Thank you for choosing Laundry Caddie. We’ll follow up to confirm your first pickup.',
      'Plan: ' + plan,
      'Pickup address: ' + pickup,
      ...(giftCardSignup ? ['We’ll contact you before renewal to confirm whether you want to continue.'] : []),
      'Keep the attached terms and care standards for your records.',
    ]],
    ['staff', 'New Laundry Caddie subscription', [
      'Plan: ' + plan,
      'Name: ' + (details.individual_name || shipping?.name || details.name || ''),
      'Email: ' + (details.email || ''),
      'Phone: ' + (details.phone || ''),
      ...(giftCardSignup ? ['Gift-card signup: verify redemption and confirm renewal. If the customer does not want to continue, schedule the subscription to end before the next charge.'] : []),
      'Pickup address: ' + pickup,
    ]],
  ];
  for (const [audience, subject, lines] of emails) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + RESEND_API_KEY,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'laundry-subscription/' + session.id + '/' + audience,
      },
      body: JSON.stringify({
        from: SUBSCRIPTION_TEST_FROM,
        to: [SUBSCRIPTION_TEST_EMAIL_TO],
        subject: '[TEST · ' + audience + '] ' + subject,
        text: [...lines, '', 'Terms version: ' + version, 'Accepted: ' + session.metadata.terms_accepted_at].join('\n'),
        attachments: [{ filename: 'laundry-caddie-accepted-terms.html', content: attachment }],
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Test email provider rejected the message');
  }
}

async function webhook(req, res) {
  const secret = process.env.STRIPE_TEST_WEBHOOK_SECRET;
  if (!secret || !/^(sk|rk)_test_/.test(key ?? '')) return reply(res, 503, 'Stripe test webhook is not configured.');
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 65536) return reply(res, 413, 'Request too large.');
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  if (!validSignature(body, req.headers['stripe-signature'] ?? '', secret)) return reply(res, 400, 'Invalid Stripe signature.');
  const event = JSON.parse(body.toString('utf8'));
  const id = event.data?.object?.id ?? '';
  if (event.livemode !== false || !/^cs_test_\w+$/.test(id) ||
      !['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type) ||
      event.data.object.metadata?.laundry_checkout !== 'weekly-subscription') {
    return reply(res, 200, 'Skipped.');
  }
  const session = await stripe('checkout/sessions/' + id);
  if (acceptedSession(session) && ['paid', 'no_payment_required'].includes(session.payment_status)) await notify(session);
  return reply(res, 200, 'Processed.');
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, origin);
    if (req.method === 'POST' && url.pathname === '/subscription-test/webhook') return await webhook(req, res);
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
      if (!acceptedSession(session)) return reply(res, 400, 'No completed test checkout was found.');
      return reply(res, 200, await printableTerms(session), 'text/html');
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
