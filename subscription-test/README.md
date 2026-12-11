# Subscription checkout review

This test flow uses the existing site design. It does not replace the production signup page or change shared Stripe settings. Use Node.js 20 or later.

Set these environment variables on the server:

- `STRIPE_TEST_SECRET_KEY` — Stripe test-mode secret or restricted key with access to read prices and read and create Checkout Sessions. Keep it out of GitHub and chat.
- `STRIPE_TEST_REGULAR_PRICE_ID=price_1UlZDQHXIPoZAUo1q8B7TJ1G` — Regular, $159 per month.
- `STRIPE_TEST_LARGE_PRICE_ID=price_1UlZDdHXIPoZAUo1X4EhY1oN` — Large, $189 per month.
- `SUBSCRIPTION_TEST_ORIGIN` and `PORT` are optional. They default to `http://localhost:8787` and `8787`.

Run `node subscription-test/server.mjs`, then open `http://localhost:8787/subscription-test/`. Test both plans with Stripe test payment details. Verify the required checkbox, email, phone, and shipping-address collection, and confirm the recipient name appears with the address. Check that the printed terms show the version and acceptance timestamp. Check the corresponding Checkout Session and Subscription metadata in Stripe for the same values. Preserve the original versioned HTML when issuing future terms versions.

## Test customer and staff emails

This branch includes automatic emails using Resend. Alternatively, use the existing Stripe notification workflow if it can deliver both copies, and leave this webhook unregistered to avoid duplicate messages.

- Set `STRIPE_TEST_WEBHOOK_SECRET` from a Stripe test-mode endpoint or Stripe CLI forwarding session.
- Subscribe to `checkout.session.completed` and `checkout.session.async_payment_succeeded` at `/subscription-test/webhook`.
- Set `RESEND_API_KEY`, `SUBSCRIPTION_TEST_FROM` (an authorized sender in Resend), and `SUBSCRIPTION_TEST_EMAIL_TO` (an inbox you control).
- Complete each plan with sample data. Both emails go to the test inbox and are labeled by audience. Open the attached HTML and print it to PDF to check the exact terms, version, and acceptance timestamp.

When testing on a hosted environment, use an HTTPS origin. The checkout and email endpoints accept only test-mode Stripe data. Before enabling production checkout, test both prices, both emails, and gift-card redemption on the new Sessions. A production deployment needs a live Stripe webhook, a verified sender, customer and staff recipient routing, and a retry ledger if notifications can be replayed beyond the email provider’s idempotency window. Retire only the old Laundry Caddie payment links after the replacement has been approved.

## Gift-card signups

Gift Up codes still go in Stripe’s promo-code field. The optional gift-card checkbox flags the signup for staff follow-up, and Stripe displays an explanation near its Subscribe button. Staff should confirm Gift Up redemption, check the next charge date, and schedule cancellation at the end of the covered billing period if the customer does not opt in to continue. For a gift card covering the first billing period only, use **Cancel at end of billing period** in Stripe. The checkbox is a follow-up signal, not proof of redemption or an automatic billing change. Check the Stripe discount and Gift Up records as well.

For gift-card testing, use a code that covers the full initial amount and verify Checkout shows $0 due, permits completion without a payment method, and still sends both test emails. Also use a partial-value code and verify Stripe collects payment for the remaining amount. A subscription can still produce a renewal invoice, so keep the staff renewal check in place.
