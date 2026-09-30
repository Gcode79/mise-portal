-- 023_invoice_paid_by_email.sql
--
-- STATUS: NOT APPLIED — needs Joshua's explicit approval (remote DB write).
-- Do not apply until the zero-gap gate is met.
--
-- Record who actually paid an invoice. Magic-invite members can now pay
-- invoices (cycle-2 N2), and project.client_email may be a different person
-- (or empty) — without this, the paying member gets no receipt or release
-- email, and the paper trail goes to the wrong inbox.
--
-- Written at checkout-session creation by createCheckoutSession()
-- (src/lib/invoices.js) from the signed-in payer's email. The Connect
-- webhook reads it back (tolerantly — the property is simply undefined
-- pre-023, and getProjectInvoice selects *) and the money-email functions
-- in src/lib/vaultRelease.js notify BOTH client_email and paid_by_email
-- (deduped).
--
-- Nullable, no backfill: historical invoices keep client_email-only
-- behavior. Best-effort write — a missing column pre-023 must never break
-- checkout, so the writer catches and logs instead of throwing.

alter table public.invoices
	add column if not exists paid_by_email text;
