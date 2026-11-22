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

-- ── PROPOSED ADDITION — minimum baseline ASSUMPTION, not observed ──
-- production evidence. The migration chain enables RLS on
-- public.users (000) but creates no policy on it anywhere, while
-- production presupposes pre-chain users policies (003's comments
-- rely on them) that were never captured in preserved records —
-- no pg_policies dump or policy text for public.users exists in
-- the workspace. On a chain-fresh stack this leaves every
-- user-scoped read of public.users denied, so the app's role
-- lookup (src/lib/roles.js getUserRole) defaults every user to
-- 'client' and a studio cannot be recognized as its project's
-- agency. The policy below is the smallest own-row read that
-- restores the presupposed behavior: SELECT only, own row only.
-- It grants no INSERT/UPDATE/DELETE and no cross-user read. It is
-- a harness baseline assumption to be replaced by the real
-- production policy text if that is ever captured; it is not a
-- verified clone of any production policy.
create policy "harness_users_select_own" on public.users
  for select to authenticated
  using (id = auth.uid());
