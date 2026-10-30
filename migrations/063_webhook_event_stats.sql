-- 063_webhook_event_stats.sql
--
-- W2-6: webhook health. The panel reads delivery claims from
-- processed_stripe_events (migration 006) — one row per event the
-- handlers claimed AFTER handling it successfully. Aggregating that
-- table per type on every page load would scan an ever-growing
-- ledger, so the aggregation lives in this view: counts per event
-- type, 24-hour and 7-day windows (evaluated at query time), and
-- the last claim per type.
--
-- What the view cannot show, the page states in words: failed
-- deliveries leave no claim row, payloads were never stored, and
-- Stripe-side attempt history lives only in Stripe.

create or replace view public.webhook_event_stats as
select
	type,
	count(*)::bigint as total,
	count(*) filter (where created_at >= now() - interval '24 hours')::bigint as last_24h,
	count(*) filter (where created_at >= now() - interval '7 days')::bigint as last_7d,
	max(created_at) as last_at
from public.processed_stripe_events
group by type;

comment on view public.webhook_event_stats is
	'Per-type delivery claim counts for the /admin/webhooks health panel (W2-6). Source: processed_stripe_events claims, written after successful handling.';

revoke all on public.webhook_event_stats from anon, authenticated;
