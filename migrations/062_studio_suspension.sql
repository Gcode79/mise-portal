-- 062_studio_suspension.sql
--
-- W2-5: studio controls. Suspend / reinstate is an admin control on a
-- studio account: while suspended_at is set, the studio's own
-- sign-in is blocked at the central session gate in hooks.server.js
-- (the same single enforcement point the soft-delete gate uses).
-- Suspension is deliberately narrow: the studio's subscription keeps
-- billing, and the studio's CLIENTS keep their portal access — only
-- the studio's workspace sign-in stops. Reinstate clears the stamp.
-- Every use is written to admin_actions by the control itself
-- (migration 060's ledger).

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS suspended_at timestamptz;
