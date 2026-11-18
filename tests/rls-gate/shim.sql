-- tests/rls-gate/shim.sql — DISPOSABLE-TEST-ONLY platform shim.
--
-- The Mise migration chain (migrations/) targets a Supabase project: it
-- assumes the platform roles (anon / authenticated / service_role), the
-- auth schema with auth.uid(), and the storage schema with
-- storage.foldername(). None of that exists on a plain PostgreSQL 16,
-- which is what this gate runs on (CI container / local cluster).
--
-- This file recreates the SMALLEST platform surface the chain touches,
-- with Supabase's semantics:
--   * service_role bypasses RLS (BYPASSRLS), like Supabase.
--   * anon / authenticated receive Supabase's default table grants on
--     public tables (CRUD); RLS policies — the thing under test — are
--     the gate, exactly as in production.
--   * auth.uid() resolves the JWT `sub` claim the test helpers set in
--     request.jwt.claims (same contract as Supabase's auth.uid()).
--
-- It is applied ONLY to the disposable gate database, before the
-- migrations. It is not a migration and must never run against a real
-- Supabase project (there it would collide with the platform's own
-- objects; every statement below is IF NOT EXISTS / OR REPLACE, but
-- the roles' attributes are asserted, not merged).

-- ---------------------------------------------------------------- roles
DO $$ BEGIN CREATE ROLE anon NOLOGIN NOINHERIT;          EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN NOINHERIT; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER ROLE service_role BYPASSRLS;

-- ------------------------------------------------------------ extensions
-- Supabase installs uuid-ossp in an `extensions` schema; the test
-- helpers call extensions.uuid_generate_v4() for new user ids.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;

-- ----------------------------------------------------------------- auth
CREATE SCHEMA IF NOT EXISTS auth;

-- Only the columns the test helpers (tests.create_supabase_user) write.
CREATE TABLE IF NOT EXISTS auth.users (
    id uuid PRIMARY KEY,
    email text,
    phone text,
    raw_user_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
    raw_app_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$
    SELECT COALESCE(
        NULLIF(current_setting('request.jwt.claim.sub', true), ''),
        NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
    )::uuid
$$;

-- Supabase's auth.jwt(): the full claims object (migration 032 reads
-- the caller identity out of it).
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
LANGUAGE sql STABLE
AS $$
    SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;

GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

-- -------------------------------------------------------------- storage
CREATE SCHEMA IF NOT EXISTS storage;

CREATE TABLE IF NOT EXISTS storage.buckets (
    id text PRIMARY KEY,
    name text NOT NULL,
    owner uuid,
    public boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS storage.objects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bucket_id text REFERENCES storage.buckets(id),
    name text,
    owner uuid,
    metadata jsonb,
    version text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    last_accessed_at timestamptz
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

-- Supabase's storage.foldername(): the path segments of an object name
-- except the final (file) segment.
CREATE OR REPLACE FUNCTION storage.foldername(name text) RETURNS text[]
LANGUAGE sql IMMUTABLE
AS $$
    SELECT CASE
        WHEN name IS NULL THEN NULL
        ELSE (string_to_array(name, '/'))[1 : array_length(string_to_array(name, '/'), 1) - 1]
    END
$$;

GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO anon, authenticated;
GRANT ALL ON storage.objects, storage.buckets TO service_role;

-- ------------------------------------------- public schema Supabase defaults
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
-- Tables the migrations are about to create (created by the harness
-- superuser) pick up Supabase's default grants; RLS does the gating.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT ALL ON TABLES TO service_role;
