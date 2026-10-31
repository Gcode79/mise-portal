-- 000_base_schema.sql — the pre-001 base schema, reconstructed.
--
-- WHY THIS FILE EXISTS (Lane A finding, 2026-10-31): the numbered
-- chain was never self-bootstrapping. Migration 001 ALTERs
-- public.users, 002 backfills public.projects.agency_id, 003 rewrites
-- policies on six tables, 005 "extends the EXISTING project_files
-- table" — but no numbered migration CREATES those tables. They were
-- born in the pre-chain era (Supabase dashboard / SQL editor, Sept
-- 2026) and exist only in production's history. A fresh database —
-- the staging project — halted at 001: relation "public.users" does
-- not exist. This file reconstructs the base in its pre-001 form so
-- the chain runs 000 -> 064 on any fresh Supabase project.
--
-- DERIVATION: every table and column below is one the chain or the
-- app references as already existing, cross-checked three ways —
-- (1) the migrations' own ALTER/backfill/policy references,
-- (2) columns no migration ever adds but the current code reads or
-- writes (brand_color, projects.status, projects.logo_url,
-- project_files.uploaded_by), (3) the timestamped reconstruction
-- 20260920195409 (subscription_status, stripe_customer_id — carried
-- HERE because 001's backfill reads subscription_status while the
-- runner sorts that file last; its IF NOT EXISTS statements then
-- no-op when reached).
--
-- THE PRODUCTION EDGE, designed for explicitly: when Lane B runs the
-- chain against PRODUCTION, 000 presents as unapplied. It must be a
-- true no-op there — and it is, by construction: every statement is
-- CREATE ... IF NOT EXISTS or ENABLE ROW LEVEL SECURITY (already on),
-- and the file contains NO data statements at all (no INSERT, no
-- UPDATE, no DELETE, no backfill). On production every object below
-- already exists, so nothing is created, altered, or touched; the
-- runner simply records 000 in the ledger. No record-only listing
-- (the 056-058 pattern) is needed: the file is safe to EXECUTE
-- anywhere, which staging proves on every Lane A run.
--
-- users.id intentionally carries NO foreign key to auth.users in
-- this reconstruction: the seed and the chain must be able to create
-- base rows without an auth counterpart, and the app resolves the
-- auth-to-row link by id equality in code. (Production's live
-- constraint set is main's cross-check at QC; because this file
-- no-ops there, a divergence would be cosmetic, never destructive.)

CREATE TABLE IF NOT EXISTS public.users (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	email text NOT NULL,
	role text NOT NULL DEFAULT 'client',
	subscription_status text DEFAULT 'none',
	stripe_customer_id text UNIQUE,
	created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.projects (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	agency_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
	client_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
	project_name text,
	client_email text,
	status text NOT NULL DEFAULT 'active',
	brand_color text,
	logo_url text,
	description text,
	created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.project_files (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
	file_name text,
	file_path text,
	file_size bigint NOT NULL DEFAULT 0,
	uploaded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
	created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.project_milestones (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
	title text,
	due_date date,
	status text NOT NULL DEFAULT 'pending',
	created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.project_activities (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
	action_type text,
	description text,
	created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.deliverables (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
	title text,
	created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS projects_agency_id_idx ON public.projects (agency_id);
CREATE INDEX IF NOT EXISTS projects_client_id_idx ON public.projects (client_id);
CREATE INDEX IF NOT EXISTS project_files_project_id_idx ON public.project_files (project_id);

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deliverables ENABLE ROW LEVEL SECURITY;

