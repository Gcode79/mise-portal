-- tests/rls-gate/regression_loosen_projects_select.sql
--
-- DELIBERATE REGRESSION — disposable fixture only.
--
-- Applied by the harness ONLY when RLS_GATE_REGRESSION=1, after the
-- migration chain and fixtures, to prove the gate can fail: the
-- tenant_projects_select policy is replaced with the exact blanket
-- shape migration 003 removed in production (USING (true) for every
-- authenticated caller). The hand-written suite must then fail, and
-- its TAP output must name the cross-tenant isolation assertion:
--   "cross-tenant isolation: agency B cannot select agency A projects"
-- (Observed cascade, local proof 2026-11-18: the project_messages
-- assertion fails with it — 052's message policy delegates tenancy
-- to projects visibility — while files/milestones/activities hold,
-- because their policies re-check agency_id/client_id directly.)
--
-- Never apply anywhere but the disposable gate database.

DROP POLICY tenant_projects_select ON public.projects;
CREATE POLICY tenant_projects_select ON public.projects
    FOR SELECT TO authenticated
    USING (true);
