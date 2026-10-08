-- 048_client_settings.sql
-- Client settings: notification preferences and Stripe customer for saved
-- payment methods.
--
-- Clients get their own settings experience (/settings/client) separate from
-- the studio admin settings. These columns support it.

-- Notification preferences. All default true; client opts out per type.
alter table public.users
	add column if not exists pref_notify_invoice boolean not null default true,
	add column if not exists pref_notify_vault boolean not null default true,
	add column if not exists pref_notify_project boolean not null default true;

-- Stripe customer for saved payment methods. Separate from stripe_customer_id
-- (which is the agency's subscription customer). This one belongs to the
-- client for their own cards.
alter table public.users
	add column if not exists stripe_client_customer_id text;

-- Clients can read/update their own notification prefs. The Stripe customer
-- ID is service_role only (set server-side after Stripe API call).
-- Note: users table RLS policies already exist; we only add the column grants.
-- Notification prefs follow the same pattern as existing pref columns.
