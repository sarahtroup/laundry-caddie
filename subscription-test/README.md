# Subscription checkout review

This test flow uses the existing site design. It does not replace the production signup page or change shared Stripe settings. Use Node.js 20 or later.

Set these environment variables on the server:

- `STRIPE_TEST_SECRET_KEY` — Stripe test-mode secret or restricted key with access to read prices and read and create Checkout Sessions. Keep it out of GitHub and chat.
- `STRIPE_TEST_REGULAR_PRICE_ID` and `STRIPE_TEST_LARGE_PRICE_ID` — monthly test price IDs for $159 and $189.
- `SUBSCRIPTION_TEST_ORIGIN` and `PORT` are optional. They default to `http://localhost:8787` and `8787`.

Run `node subscription-test/server.mjs`, then open `http://localhost:8787/subscription-test/`. Test both plans with Stripe test payment details. Verify the required checkbox, email, phone, and shipping-address collection, and confirm the recipient name appears with the address. Check that the printed terms show the version and acceptance timestamp. Check the corresponding Checkout Session and Subscription metadata in Stripe for the same values. Preserve the original versioned HTML when issuing future terms versions.

## Existing notification workflow

Configure the Laundry Caddie customer and staff notifications from the completed subscription Checkout Session. Send the welcome email once payment is confirmed (including asynchronous confirmation if those payment methods are enabled). Filter to Sessions with Laundry Caddie terms metadata, and use the session ID to avoid duplicate emails. Include the plan, pickup address, next steps, terms version, and acceptance timestamp. Include the private checkout return URL for the printable accepted copy in the emails, or attach a print export of the accepted terms. The printable page itself contains no customer contact details. Confirm receipt in both inboxes during testing.

This server must have an HTTPS host for customer-facing use. Before live rollout, confirm both test signups, notification delivery, and any existing gift-card promotion behavior with the new Checkout Sessions. After approval, activate a live-mode implementation and retire the old Laundry Caddie payment links when the replacement is ready.
