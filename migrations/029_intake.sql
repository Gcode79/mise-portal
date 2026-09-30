-- 029_intake.sql — Client intake questionnaires, v1.
--
-- One questionnaire per project: the studio defines questions (text /
-- textarea / select), the client answers them in the portal. Submissions
-- are atomic via submit_intake_answers() — validation + delete + insert in
-- a single transaction, fail-closed on archived projects.
--
-- Tight v1 scope: no conditional logic, no file-upload answers, no
-- multi-page flow, no question editing (delete + re-add).

create table public.intake_questions (
	id uuid primary key default gen_random_uuid(),
	project_id uuid not null references public.projects(id) on delete cascade,
	agency_id uuid not null references public.users(id) on delete cascade,
	question_text text not null check (char_length(question_text) between 1 and 500),
	question_type text not null check (question_type in ('text', 'textarea', 'select')),
	options jsonb not null default '[]'::jsonb,
	is_required boolean not null default true,
	position integer not null default 0,
	created_at timestamptz not null default now(),
	check (
		(question_type = 'select'
			and jsonb_typeof(options) = 'array'
			and jsonb_array_length(options) between 2 and 20)
		or
		(question_type in ('text', 'textarea') and options = '[]'::jsonb)
	)
);
create index intake_questions_project_idx on public.intake_questions(project_id);
alter table public.intake_questions enable row level security;

create table public.intake_answers (
	id uuid primary key default gen_random_uuid(),
	question_id uuid not null references public.intake_questions(id) on delete cascade,
	project_id uuid not null references public.projects(id) on delete cascade,
	respondent_email text not null check (respondent_email <> ''),
	answer_text text not null default '' check (char_length(answer_text) <= 5000),
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	unique (question_id, respondent_email)
);
create index intake_answers_project_idx on public.intake_answers(project_id);
alter table public.intake_answers enable row level security;

-- Atomic intake submission: validates every answer, then replaces the
-- respondent's previous answers for the project in one transaction.
-- SECURITY: plain function (no definer); the app calls it with the
-- service-role client. Revoked from anon/authenticated so it is not
-- executable over PostgREST by end users.
create or replace function public.submit_intake_answers(
	p_project_id uuid,
	p_respondent_email text,
	p_answers jsonb
)
returns integer
language plpgsql
as $$
declare
	q record;
	k text;
	ans text;
	v_count integer := 0;
begin
	if not exists (select 1 from public.projects where id = p_project_id) then
		raise exception 'Project not found.' using errcode = 'P0001';
	end if;
	if exists (select 1 from public.projects where id = p_project_id and is_archived) then
		raise exception 'Project is archived.' using errcode = 'P0001';
	end if;
	if p_respondent_email is null or btrim(p_respondent_email) = '' then
		raise exception 'Respondent email is required.' using errcode = 'P0001';
	end if;
	if p_answers is null or jsonb_typeof(p_answers) <> 'object' then
		raise exception 'Answers must be an object.' using errcode = 'P0001';
	end if;

	-- Reject unknown or malformed question keys before touching any rows.
	for k in select jsonb_object_keys(p_answers) loop
		if k !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
			raise exception 'Unknown question.' using errcode = 'P0001';
		end if;
		if not exists (
			select 1 from public.intake_questions
			where id = k::uuid and project_id = p_project_id
		) then
			raise exception 'Unknown question.' using errcode = 'P0001';
		end if;
	end loop;

	-- Validate every question on the project (required + select membership).
	for q in
		select * from public.intake_questions
		where project_id = p_project_id
		order by position asc, created_at asc
	loop
		ans := nullif(btrim(coalesce(p_answers ->> q.id::text, '')), '');
		if q.is_required and ans is null then
			raise exception 'Question "%" is required.', left(q.question_text, 80)
				using errcode = 'P0001';
		end if;
		if q.question_type = 'select' and ans is not null then
			if not exists (
				select 1 from jsonb_array_elements_text(q.options) o where o = ans
			) then
				raise exception 'Invalid option for question "%".', left(q.question_text, 80)
					using errcode = 'P0001';
			end if;
		end if;
	end loop;

	-- All validation passed: replace the respondent's answers atomically.
	delete from public.intake_answers
	where project_id = p_project_id and respondent_email = p_respondent_email;

	insert into public.intake_answers (question_id, project_id, respondent_email, answer_text)
	select q.id, p_project_id, p_respondent_email,
		coalesce(nullif(btrim(coalesce(p_answers ->> q.id::text, '')), ''), '')
	from public.intake_questions q
	where q.project_id = p_project_id;

	get diagnostics v_count = row_count;
	return v_count;
end;
$$;

revoke all on function public.submit_intake_answers(uuid, text, jsonb) from public, anon, authenticated;
