-- 037_founding_interest_challenge.sql — 2026-10-04
-- Adds the waitlist segmentation answer ("biggest client-project headache")
-- to the founding_interest lead-capture table.
--
-- Safe: additive column, nullable, no data backfill, no RLS change.
-- Verify after apply:
--   \d public.founding_interest  -- expect challenge text column

alter table public.founding_interest
	add column if not exists challenge text;

commit;
