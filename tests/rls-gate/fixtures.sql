-- tests/rls-gate/fixtures.sql — deterministic tenants + seed rows.
--
-- Runs ONCE against the disposable gate database, after the migration
-- chain, as the harness superuser (RLS does not apply to the seeding
-- role). Identities are created through the adopted supabase-test-
-- helpers (tests.create_supabase_user) so the pgTAP suite can
-- authenticate with tests.authenticate_as('<identifier>') — the same
-- fixtures and identities serve the baseline, regression, and restored
-- CI runs unchanged.
--
-- Tenants:
--   agency_a  — studio A, owns project A, client_c is its client
--   agency_b  — studio B, owns project B (the "other tenant")
--   client_c  — client on project A only
--   admin_d   — platform admin row in public.users (role='admin')

SELECT tests.create_supabase_user('agency_a', 'agency-a@rls-gate.test');
SELECT tests.create_supabase_user('agency_b', 'agency-b@rls-gate.test');
SELECT tests.create_supabase_user('client_c', 'client-c@rls-gate.test');
SELECT tests.create_supabase_user('admin_d',  'admin-d@rls-gate.test');

-- The chain's own on_auth_user_created trigger (0_base_functions.sql)
-- has already mirrored each auth user into public.users with the
-- default role 'client'. Assign the fixture roles on those rows.
UPDATE public.users SET role = 'agency'
WHERE id IN (SELECT id FROM auth.users
             WHERE raw_user_meta_data ->> 'test_identifier' IN ('agency_a', 'agency_b'));
UPDATE public.users SET role = 'admin'
WHERE id = (SELECT id FROM auth.users
            WHERE raw_user_meta_data ->> 'test_identifier' = 'admin_d');

-- Projects: fixed ids so the suite can name them literally.
INSERT INTO public.projects (id, agency_id, client_id, project_name, client_email)
VALUES (
    'aaaaaaaa-0000-0000-0000-000000000001',
    tests.get_supabase_uid('agency_a'),
    tests.get_supabase_uid('client_c'),
    'Project A', 'client-c@rls-gate.test'
);
INSERT INTO public.projects (id, agency_id, client_id, project_name, client_email)
VALUES (
    'bbbbbbbb-0000-0000-0000-000000000002',
    tests.get_supabase_uid('agency_b'),
    NULL,
    'Project B', NULL
);

-- Child rows on both projects.
INSERT INTO public.project_files (project_id, file_name, file_path, uploaded_by)
SELECT 'aaaaaaaa-0000-0000-0000-000000000001'::uuid, 'a-brief.pdf', 'a/brief.pdf', tests.get_supabase_uid('agency_a')
UNION ALL
SELECT 'bbbbbbbb-0000-0000-0000-000000000002'::uuid, 'b-brief.pdf', 'b/brief.pdf', tests.get_supabase_uid('agency_b');

INSERT INTO public.project_milestones (project_id, title)
VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'A milestone'),
       ('bbbbbbbb-0000-0000-0000-000000000002', 'B milestone');

INSERT INTO public.project_activities (project_id, action_type, description)
VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'created', 'A activity'),
       ('bbbbbbbb-0000-0000-0000-000000000002', 'created', 'B activity');

INSERT INTO public.deliverables (project_id, title)
VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'A deliverable'),
       ('bbbbbbbb-0000-0000-0000-000000000002', 'B deliverable');

-- Invoices: RLS-enabled with NO user-facing policies (service-role
-- only by design). One on project A.
INSERT INTO public.invoices (project_id, agency_id, amount_cents, take_rate_bps)
VALUES (
    'aaaaaaaa-0000-0000-0000-000000000001',
    tests.get_supabase_uid('agency_a'),
    120000, 300
);

-- One message on project A, sent by the studio.
INSERT INTO public.project_messages (project_id, sender_id, sender_role, sender_name, body)
VALUES (
    'aaaaaaaa-0000-0000-0000-000000000001',
    tests.get_supabase_uid('agency_a'),
    'studio', 'Agency A', 'Kickoff scheduled.'
);
