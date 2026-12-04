-- tests/rls-gate/010_tenant_isolation.sql — hand-written pgTAP suite.
--
-- These assertions state what SHOULD happen under the Mise tenant
-- model, written from the policy semantics in migrations/
-- 003_rls_hardening.sql and the service-role-only design of the
-- no-policy tables. They are the gate. (The rlsautotest-generated
-- suite runs afterwards as a supplement only; it never redefines
-- what counts as correct here.)
--
-- Semantics asserted:
--   * an agency sees and writes its own projects; a client on the
--     project sees it but cannot write it (003's deliberate
--     tightening: project UPDATE/DELETE are agency/admin only);
--   * child rows (files, milestones, activities) follow the parent
--     project's tenancy for agency and client alike;
--   * deliverables are visible to the project's agency and client;
--   * NO cross-tenant access: another agency gets zero rows on
--     select, zero effect on update/delete, and an RLS rejection on
--     insert;
--   * anonymous callers see nothing (the 2026-09-26 P0-3 class: the
--     dropped temp_webhooktest_* anon policies stay dropped);
--   * service-role-only tables deny authenticated users outright
--     (invoices: migration 006 revokes the table grant itself) and
--     remain readable by service_role;
--   * the users.role column is not writable by authenticated
--     (003's P0-2 self-promotion closure).
--
-- The whole file runs in one transaction and rolls back; the
-- committed fixtures (fixtures.sql) are the shared starting state.

BEGIN;

SELECT plan(23);

-- RLS is switched on for the core tenant tables (each helper call
-- emits one TAP result of its own).
SELECT tests.rls_enabled('public', 'projects');
SELECT tests.rls_enabled('public', 'project_files');
SELECT tests.rls_enabled('public', 'invoices');

-- ---------------------------------------------------------- agency A
SELECT tests.authenticate_as('agency_a');

SELECT is(
    (SELECT count(*)::int FROM public.projects
     WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    1, 'agency A can select its own project');

SELECT lives_ok(
    $$ INSERT INTO public.projects (agency_id, project_name)
       VALUES (tests.get_supabase_uid('agency_a'), 'A extra project') $$,
    'agency A can insert a project it owns');

UPDATE public.projects SET project_name = 'Project A renamed'
WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT is(
    (SELECT project_name FROM public.projects
     WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    'Project A renamed', 'agency A can update its own project');

-- ------------------------------------------------- cross-tenant: B
SELECT tests.authenticate_as('agency_b');

SELECT is(
    (SELECT count(*)::int FROM public.projects
     WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    0, 'cross-tenant isolation: agency B cannot select agency A projects');

UPDATE public.projects SET project_name = 'seized'
WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
DELETE FROM public.projects
WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT tests.authenticate_as_service_role();
SELECT is(
    (SELECT project_name FROM public.projects
     WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    'Project A renamed',
    'cross-tenant isolation: agency B cannot update agency A projects');
SELECT ok(
    EXISTS (SELECT 1 FROM public.projects
            WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    'cross-tenant isolation: agency B cannot delete agency A projects');
SELECT tests.authenticate_as('agency_b');

SELECT throws_ok(
    $$ INSERT INTO public.projects (agency_id, project_name)
       VALUES (tests.get_supabase_uid('agency_a'), 'forged') $$,
    '42501', NULL,
    'cross-tenant isolation: agency B cannot insert a project owned by agency A');

SELECT is(
    (SELECT count(*)::int FROM public.project_files
     WHERE project_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    0, 'cross-tenant isolation: agency B cannot select agency A project files');

SELECT is(
    (SELECT count(*)::int FROM public.project_milestones
     WHERE project_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    0, 'cross-tenant isolation: agency B cannot select agency A milestones');

SELECT is(
    (SELECT count(*)::int FROM public.project_activities
     WHERE project_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    0, 'cross-tenant isolation: agency B cannot select agency A activities');

SELECT is(
    (SELECT count(*)::int FROM public.deliverables
     WHERE project_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    0, 'cross-tenant isolation: agency B cannot select agency A deliverables');

SELECT is(
    (SELECT count(*)::int FROM public.project_messages
     WHERE project_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    0, 'cross-tenant isolation: agency B cannot view agency A project messages');

-- ---------------------------------------------------------- client C
SELECT tests.authenticate_as('client_c');

SELECT is(
    (SELECT count(*)::int FROM public.projects
     WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    1, 'client C can select the project they are a client on');

UPDATE public.projects SET project_name = 'client edit'
WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT tests.authenticate_as_service_role();
SELECT is(
    (SELECT project_name FROM public.projects
     WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    'Project A renamed', 'client C cannot update the project (agency-only writes)');
SELECT tests.authenticate_as('client_c');

SELECT is(
    (SELECT count(*)::int FROM public.deliverables
     WHERE project_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
    1, 'client C can select deliverables on their project');

-- ------------------------------------------- service-role-only table
SELECT tests.authenticate_as('agency_a');

SELECT throws_ok(
    $$ SELECT count(*) FROM public.invoices $$,
    '42501', NULL,
    'authenticated users are denied invoices outright (006 revokes the grant; service-role-only table)');

SELECT tests.authenticate_as_service_role();

SELECT ok(
    (SELECT count(*)::int FROM public.invoices) >= 1,
    'service_role can select invoices (fixture sanity)');

-- ------------------------------------------------------------- anon
SELECT tests.clear_authentication();
SELECT set_config('role', 'anon', true);

SELECT is(
    (SELECT count(*)::int FROM public.projects),
    0, 'anon cannot select any projects');

SELECT is(
    (SELECT count(*)::int FROM public.deliverables),
    0, 'anon cannot select any deliverables (P0-3 class)');

-- ------------------------------------------- self-promotion (P0-2)
SELECT tests.authenticate_as('agency_a');

SELECT throws_ok(
    $$ UPDATE public.users SET role = 'admin'
       WHERE id = tests.get_supabase_uid('agency_a') $$,
    '42501', NULL,
    'authenticated cannot update the users.role column (P0-2)');

SELECT * FROM finish();
ROLLBACK;
