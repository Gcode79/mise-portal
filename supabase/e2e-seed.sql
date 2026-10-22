-- supabase/seed.sql
--
-- E2E Auth-Matrix deterministic seed.
-- Creates two projects and public user profiles for tenant-boundary testing.
-- Auth users are created via GoTrue Admin API in the workflow (not SQL).
-- All UUIDs are hardcoded for deterministic test assertions.
-- Password for all test users: 'password123' (bcrypt via pgcrypto).
--
-- Applied to the shadow DB in CI before Playwright runs.

-- Ensure pgcrypto for password hashing
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Hardcoded UUIDs for deterministic tests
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
