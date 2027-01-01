# Interaction States — the canonical contract

Every consequential surface in Mise Portal speaks the same state
vocabulary and uses the same three shared components. This doc is the
contract; the components live in `src/lib/components/` and are styled
only with `src/lib/theme.css` tokens.

## The state list

loading · empty · success · pending · failure · permission-denied ·
expired-session · retry · duplicate-submission · mobile · billing ·
cancellation. A surface either implements a state through the shared
components below or names why it does not apply.

## `<FormShell>` — the one form contract

Generalizes the dashboard/new + admin pattern. `use:enhance` drives
idle → submitting → success | failure:

- While submitting, the whole fieldset disables — double-click,
  Enter-mashing, and refresh-resubmit cannot re-fire the action — the
  submit button swaps to a spinner + pending label, and the form
  carries `aria-busy`.
- Failure is the caller's contract: the action returns `fail(4xx,
  { ...values, error })` so **every entered value re-renders** — no
  surface may clear a form on failure. The error renders in a
  `role="alert"` summary at the top of the form.
- An optional secondary submit (login's "Create account") rides the
  same form via `formaction` and disables with the fieldset.
- Adopted by: login (email + OTP verify forms), signup, invite
  accept, settings subscribe. Migration order for the remaining
  plain-POST forms: dashboard quick forms next.

## `<StatePanel>` — empty / failure / permission panels

Kinds: `empty`, `failure` (renders `role="alert"`), `denied`,
`expired`. Rules enforced by construction:

- Every empty state names the next action (the dashboard first-run
  card is the model: explainer + single CTA).
- Every failure panel offers a **recovery action**, not just copy —
  the invite page's "ask the studio" is a rendered action, not a
  sentence.
- Expired-session panels route through `/login?next=<current path>`.

## `<PendingConfirm>` — money-return confirmation

For any Stripe Checkout return. Props: `pollUrl`, `pendingText`,
`confirmedText`, `cancelledText` (+ `cancelled` when the return was a
cancel). **Invariant: success renders only on a server-confirmed
state flip.** The return URL parameter starts the poll; it never
asserts the outcome. The poll endpoint answers `{ confirmed }` from
backend state (invoice row / subscription row, webhook-maintained).
On timeout the component says so and offers a manual re-check — it
never upgrades itself to success. First consumer: settings subscribe
return (polls `/api/billing/subscription-status`); the pattern's
origin is the project page's payment-status poll.

## Server duplicate-prevention contract

- Every Stripe-mutating action takes a deterministic idempotency key
  of the house shape `<action>-<entityId>-<intentFingerprint>` (see
  `src/lib/invoices.js`, `src/lib/planChange.js`). Subscribe's key is
  `subscribe-<userId>-<priceId>`: a repeat submit inside Stripe's
  idempotency window replays the same Checkout Session instead of
  minting an orphan.
- Every state-changing form action that creates a row first checks
  the natural unique key.
- Client-side, FormShell's disabled fieldset is the paired guard.

## Expired-session destination threading

Login validates `?next=` (`safeNext` in
`src/routes/login/+page.server.js` — same-origin paths only). Guarded
loads and actions must bounce to `/login?next=<their path>` so a user
whose session expires mid-task returns to their surface after
re-authenticating: dashboard, dashboard/new, settings (+ its
actions), settings/client.

## Input-preservation & recovery rules (all surfaces)

1. A failed submit returns every user-entered field.
2. Errors render in a `role="alert"` summary and inline at the field
   where the field is identifiable.
3. Every failure state names the recovery action in the same visual
   block (retry, change email, contact support — the address shown,
   as `+error.svelte` models with support@miseportal.com).
4. Pending states always disable resubmission and always resolve to
   success or failure — no spinner without an exit.

## MER-126 discipline

Financial state anywhere in the UI comes only from backend evidence
(invoice/subscription rows, webhook-confirmed flips). The
vault/delivery proof on marketing surfaces is illustrative only,
rendered from labeled sample data, and never wired to a live payment
state. Wording describes what the mechanism does, never claims a
release happened that the backend has not recorded.
