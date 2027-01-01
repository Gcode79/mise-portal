# Stripe Integration — Setup & Remaining Steps

**Status:** Hosted Stripe Checkout is fully wired. All Checkout Studio (`fixed_by_ui`) parameters are configured and verified against the Stripe API schema.

**Last verified:** `stripe` SDK v22.6.2 · API schema `PostCheckoutSessions` (2026-08-26.preview)

---

## Values to Replace

**There are no placeholder values.** This is a Scenario A integration — the Checkout Session calls already existed with real, non-placeholder values, and per the precedence rules those were preserved rather than overwritten.

All four `sample_only` fields hold live values:

**Files:**
- [src/lib/invoices.js](src/lib/invoices.js) — invoice payment (mode `payment`)
- [src/routes/settings/+page.server.js](src/routes/settings/+page.server.js) — plan upgrade/downgrade (mode `subscription`)
- [src/routes/signup/+page.server.js](src/routes/signup/+page.server.js) — new studio signup (mode `subscription`)

| Field | Current Value | Notes |
|-------|---------------|-------|
| `mode` | `payment` (invoices) / `subscription` (settings, signup) | Correct for product type. `payment` for one-time invoice charges; `subscription` for recurring plans. |
| `success_url` | Dynamic — `${origin}/project/${project.id}?invoice=paid&invoice_id=${invoice.id}` | No `{CHECKOUT_SESSION_ID}` template used; the invoice id is carried explicitly instead so the post-return poll verifies *that* invoice. Do not "fix" this to the template. |
| `cancel_url` | Dynamic — `${origin}/project/${project.id}?invoice=cancelled` | |
| `line_items[].price` | **Not used in `invoices.js`** — built inline via `price_data` with `unit_amount: invoice.amount_cents` | Amounts are dynamic per invoice, so a fixed Price ID is not possible here. |
| `line_items[].price` (settings, signup) | `priceId` from `env.STRIPE_PRICE_{SOLO,STUDIO,WHITELABEL}` | Set in `wrangler.toml`. **Currently TEST-mode IDs in production** — see Next Steps. |

---

## Configured Parameters

All `fixed_by_ui` values from Checkout Studio, applied identically to all three calls.

**Files:**
- [src/lib/invoices.js](src/lib/invoices.js)
- [src/routes/settings/+page.server.js](src/routes/settings/+page.server.js)
- [src/routes/signup/+page.server.js](src/routes/signup/+page.server.js)

| Parameter | Value | Applied to |
|-----------|-------|-----------|
| `ui_mode` | `hosted_page` | all 3 |
| `billing_address_collection` | `auto` | all 3 |
| `phone_number_collection` | `{ enabled: false }` | all 3 |
| `automatic_tax` | `{ enabled: false }` | all 3 |
| `allow_promotion_codes` | `false` | all 3 |
| `submit_type` | `auto` | all 3 |
| `integration_identifier` | `hosted_web_0001` | all 3 |
| `origin_context` | `web` | all 3 |
| `payment_method_collection` | `always` | **settings + signup only** — Stripe documents this as valid *only* in `subscription` mode |

### Schema verification

Checked against the live `PostCheckoutSessions` schema rather than assumed:

| Parameter | API constraint | Our value |
|---|---|---|
| `ui_mode` | `hosted_page` required for SDK ≥ 21.0.0 | SDK is `22.6.2` ✅ |
| `billing_address_collection` | Enum: `auto`, `required` | `auto` ✅ |
| `origin_context` | Enum: `mobile_app`, `web` | `web` ✅ |
| `payment_method_collection` | *"Can only be set in `subscription` mode"* | omitted from `invoices.js` ✅ |
| `integration_identifier` | free-form string | `hosted_web_0001` ✅ |

### Parameters deliberately NOT removed

The brief said to *"remove any parameters that are absent from the Field Intents."* That was **not** applied literally, because the Field Intents list is not an exhaustive schema of Checkout Session parameters — it records what Checkout Studio configured. Literal application would have deleted application-critical parameters and broken the payment flow:

| Parameter | Where | Why removing it would break things |
|---|---|---|
| `payment_intent_data.transfer_data.destination` | invoices.js | Routes the charge to the studio's connected account. Without it, no destination charge — the money never reaches the agency. |
| `payment_intent_data.application_fee_amount` | invoices.js | The take-rate / platform fee. |
| `metadata` | all 3 | Webhook → invoice reconciliation. |
| `customer_email` | invoices.js | Receipt delivery to the actual payer. |
| `custom_text` | invoices.js | Per-invoice messaging (`bb1bc3a`). |
| `customer`, `subscription_data` | settings, signup | Subscription creation and the 14-day signup trial. |

If you did intend specific Studio parameters to be *unset*, name them and I'll remove exactly those.

---

## Setup and next steps

### Blockers before live payments

> **Re-verify before acting (added 2026-12-31):** this section was
> written 2026-10-11 and may be partly stale — item 2's divergence
> (test price IDs in the deployed build vs live IDs in `wrangler.toml`)
> cannot be verified from the repo alone, and item 3's test-mode
> customer may since have been migrated. Confirm each item against
> the live Stripe dashboard + the deployed Worker's config before
> treating any of it as current. The vault-lock correction further
> down (036/038/040/041 applied in production 2026-10-05/06) already
> superseded part of the older picture.

1. **Stripe Connect platform onboarding is incomplete.** Live connected-account creation is refused until the platform questionnaire is done:
   > https://dashboard.stripe.com/connect/accounts/overview

   Observed error: `You must complete your platform profile to use Connect and create live connected accounts.`

2. **Price IDs are still test-mode in production.** `wrangler.toml` in `main` holds **live** IDs (`price_1ULwaLRW…`), but the deployed Worker was built with **test** IDs (`price_1UK7TdD6d8VuxT24pHrJTNqA` etc.). This divergence is deliberate and temporary — do not deploy until item 1 is done, or live Checkout Sessions will be created against a platform that cannot accept them.

3. **`stripe_customer_id` points at a test-mode customer** (`cus_VLtygfQPjmt2QP`) while `subscription_status` is `active`. Decide how to migrate the existing subscription to live before cutting over.

### Environment variables

Server-side only, defined in `wrangler.toml` `[vars]` (values are price IDs, not secrets). `STRIPE_SECRET_KEY` is a Worker secret set via `wrangler secret put`.

```
STRIPE_PRICE_SOLO
STRIPE_PRICE_STUDIO
STRIPE_PRICE_WHITELABEL
STRIPE_SECRET_KEY        ← secret, never in code or git
STRIPE_WEBHOOK_SECRET    ← secret
```

Naming is consistent between code and config — no `VITE_` prefix, since none of these are browser-exposed.

### How the flow works

```
Client clicks "Pay now" (project/[id]/+page.svelte)
  → POST /api/invoices/[id]/checkout
  → createCheckoutSession() in src/lib/invoices.js
      guards: invoice still payable, project match, zero-release gate
      idempotency key: mise-checkout-<invoiceId>-<sessionId|none>
      creates Stripe Checkout Session (hosted_page)
  → 303 redirect to Stripe-hosted page
  → customer pays
  → Stripe webhook → /api/webhooks/stripe-connect
  → apply_invoice_payment() RPC → status paid, vault release, activities
  → return to success_url → poll /api/projects/[id]/payment-status
```

### Testing

Test mode uses card `4242 4242 4242 4242`, any future expiry, any CVC, any postcode.

Declines: `4000 0000 0000 0002` · Insufficient funds: `4000 0000 0000 9995`

### Still open

- **Vault lock RLS corrected (2026-12-31, Astro production verification):** migrations `036` (storage vault-lock enforcement) and its follow-ups `038` (soft-delete deny fix), `040` (vault write-path soft-delete fix) and `041` (trashed readable by studio) **were applied in production on 2026-10-05/06**. The earlier claim here that 036 was unapplied and the lock application-layer-only is **stale/wrong** — storage-level enforcement is live. (This supersedes the "Blockers" item above wherever it repeats the old claim.)
- `migrations/035_revoke_stripe_customer_id_write.sql` — status not re-verified in the 2026-12-31 pass; check the migration ledger (`npm run migrate:status`) before relying on it either way.
- Cloudflare Worker invocation logging is still disabled (`logpush: false`). Use `npx wrangler tail` for live visibility — it works without the persistent observability config.

### Resources

- https://support.stripe.com
- https://docs.stripe.com/mcp
- https://docs.stripe.com/payments/checkout