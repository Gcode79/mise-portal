-- Production drift simulation for the compatibility rehearsal.
-- Reproduces, on top of the committed chain (000-065), the
-- out-of-band deliverables shape observed in production by the
-- read-only inventory of 2026-11-20 (preflight Q3/Q8/Q9):
--   file_url text NOT NULL, no default
--   status text, DEFAULT 'pending_approval'
--   is_final_brand_asset boolean, DEFAULT false
-- (Column order differs from production — appended rather than
-- interleaved; behavior is identical. The rehearsal table is
-- empty at this point, so SET NOT NULL is safe.)
alter table public.deliverables add column file_url text;
alter table public.deliverables alter column file_url set not null;
alter table public.deliverables add column status text default 'pending_approval';
alter table public.deliverables add column is_final_brand_asset boolean default false;
