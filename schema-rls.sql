-- schema-rls.sql
-- 1) Link users.id to the Supabase Auth identity, not a random UUID.
ALTER TABLE users
  ADD CONSTRAINT users_id_auth_fkey FOREIGN KEY (id) REFERENCES auth.users (id) ON DELETE CASCADE;

-- 2) Auto-create a users row each time a new auth user signs up (magic link).
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.users (id, email, role)
  VALUES (NEW.id, NEW.email, 'client');
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 3) Turn on Row Level Security.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deliverables ENABLE ROW LEVEL SECURITY;

-- 4) Grants: `authenticated` (a logged-in client) can read/write through policies.
--    `anon` gets nothing, so pre-login requests see zero rows.
GRANT SELECT ON public.users TO authenticated;
GRANT SELECT ON public.projects TO authenticated;
GRANT SELECT ON public.deliverables TO authenticated;
GRANT UPDATE ON public.deliverables TO authenticated;

-- 5) Policies.

-- users: you can read and update your own profile row only.
CREATE POLICY "own user select" ON public.users
  FOR SELECT USING (auth.uid() = id);
CREATE POLICY "own user update" ON public.users
  FOR UPDATE USING (auth.uid() = id);

-- projects: a client sees projects assigned to them; an agency sees theirs.
CREATE POLICY "client project select" ON public.projects
  FOR SELECT USING (auth.uid() = client_id);
CREATE POLICY "agency project select" ON public.projects
  FOR SELECT USING (auth.uid() = agency_id);

-- deliverables: readable and updatable (the approve flow) only for the owner of
-- the parent project. WITH CHECK keeps the row locked to that same project.
CREATE POLICY "owner deliverable select" ON public.deliverables
  FOR SELECT USING (auth.uid() IN (
    SELECT client_id FROM public.projects WHERE id = deliverables.project_id
  ));
CREATE POLICY "owner deliverable update" ON public.deliverables
  FOR UPDATE USING (auth.uid() IN (
    SELECT client_id FROM public.projects WHERE id = deliverables.project_id
  ))
  WITH CHECK (auth.uid() IN (
    SELECT client_id FROM public.projects WHERE id = deliverables.project_id
  ));