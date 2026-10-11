-- supabase/seed.sql
--
-- E2E Auth-Matrix deterministic seed.
-- Creates three test users and two projects for tenant-boundary testing.
-- All UUIDs are hardcoded for deterministic test assertions.
-- Password for all test users: 'password123' (bcrypt via pgcrypto).
--
-- Applied to the shadow DB in CI before Playwright runs.

-- Ensure pgcrypto for password hashing
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Hardcoded UUIDs for deterministic tests
-- studio@test.local
INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
VALUES (
	(SELECT id FROM auth.instances LIMIT 1),
	'00000000-0000-0000-0000-000000000001',
	'authenticated',
	'authenticated',
	'studio@test.local',
	crypt('password123', gen_salt('bf')),
	now(), now(), now()
) ON CONFLICT (id) DO NOTHING;

-- client_a@test.local
INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
VALUES (
	(SELECT id FROM auth.instances LIMIT 1),
	'00000000-0000-0000-0000-000000000002',
	'authenticated',
	'authenticated',
	'client_a@test.local',
	crypt('password123', gen_salt('bf')),
	now(), now(), now()
) ON CONFLICT (id) DO NOTHING;

-- client_b@test.local
INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
VALUES (
	(SELECT id FROM auth.instances LIMIT 1),
	'00000000-0000-0000-0000-000000000003',
	'authenticated',
	'authenticated',
	'client_b@test.local',
	crypt('password123', gen_salt('bf')),
	now(), now(), now()
) ON CONFLICT (id) DO NOTHING;

-- Public user profiles with roles
INSERT INTO public.users (id, role, email)
VALUES
	('00000000-0000-0000-0000-000000000001', 'agency', 'studio@test.local'),
	('00000000-0000-0000-0000-000000000002', 'client', 'client_a@test.local'),
	('00000000-0000-0000-0000-000000000003', 'client', 'client_b@test.local')
ON CONFLICT (id) DO NOTHING;

-- Project A: owned by Studio, assigned to Client A
INSERT INTO public.projects (id, agency_id, client_id, project_name, status)
VALUES (
	'10000000-0000-0000-0000-000000000001',
	'00000000-0000-0000-0000-000000000001',
	'00000000-0000-0000-0000-000000000002',
	'Project A',
	'active'
) ON CONFLICT (id) DO NOTHING;

-- Project B: owned by Studio, assigned to Client B
INSERT INTO public.projects (id, agency_id, client_id, project_name, status)
VALUES (
	'10000000-0000-0000-0000-000000000002',
	'00000000-0000-0000-0000-000000000001',
	'00000000-0000-0000-0000-000000000003',
	'Project B',
	'active'
) ON CONFLICT (id) DO NOTHING;

-- Membership: Client A → Project A, Client B → Project B
-- (Studio owns both via agency_id; clients access via membership or client_id)
INSERT INTO public.project_members (project_id, user_id, email)
VALUES
	('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'client_a@test.local'),
	('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000003', 'client_b@test.local')
ON CONFLICT (project_id, user_id) DO NOTHING;
