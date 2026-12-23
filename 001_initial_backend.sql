-- Review before running. This migration creates backend tables only; it does not
-- seed, rename, reorder, or modify Codelearn's existing frontend curriculum.
begin;

create schema if not exists codelearn_private;

create table public.student_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) between 1 and 60),
  preferred_locale text not null default 'en' check (preferred_locale in ('en','te','hi')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('content_admin','platform_admin')),
  created_at timestamptz not null default now()
);

create table public.courses (
  id uuid primary key default gen_random_uuid(),
  course_key text not null unique,
  title text not null,
  status text not null default 'draft' check (status in ('draft','published','archived')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.course_translations (
  course_id uuid not null references public.courses(id) on delete cascade, locale text not null check (locale in ('en','te','hi')),
  title text not null, description text not null default '', primary key(course_id, locale)
);
create table public.modules (
  id uuid primary key default gen_random_uuid(), course_id uuid not null references public.courses(id) on delete restrict,
  legacy_key text not null, sort_order integer not null check (sort_order > 0), title text not null,
  status text not null default 'draft' check (status in ('draft','published','archived')),
  unique(course_id, legacy_key), unique(course_id, sort_order)
);
create table public.module_translations (
  module_id uuid not null references public.modules(id) on delete cascade, locale text not null check (locale in ('en','te','hi')),
  title text not null, description text not null default '', primary key(module_id, locale)
);
create table public.lessons (
  id uuid primary key default gen_random_uuid(), module_id uuid not null references public.modules(id) on delete restrict,
  legacy_key text not null, sort_order integer not null check (sort_order > 0),
  status text not null default 'draft' check (status in ('draft','published','archived')),
  unique(module_id, legacy_key), unique(module_id, sort_order)
);
create table public.lesson_translations (
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  locale text not null check (locale in ('en','te','hi')), title text not null, content jsonb not null default '{}'::jsonb,
  content_version integer not null default 1 check (content_version > 0), updated_at timestamptz not null default now(),
  primary key(lesson_id, locale)
);
create table public.lesson_levels (
  id uuid primary key default gen_random_uuid(), lesson_id uuid not null references public.lessons(id) on delete restrict,
  level_number integer not null check (level_number > 0), title text not null, passing_score smallint not null default 70 check (passing_score between 1 and 100),
  unique(lesson_id, level_number)
);
create table public.questions (
  id uuid primary key default gen_random_uuid(), level_id uuid not null references public.lesson_levels(id) on delete restrict,
  legacy_key text, question_type text not null check (question_type in ('multiple_choice','code')), difficulty text not null,
  sort_order integer not null check (sort_order > 0), unique(level_id, sort_order), unique(level_id, legacy_key), unique(id, level_id)
);
create table public.question_translations (
  question_id uuid not null references public.questions(id) on delete cascade,
  locale text not null check (locale in ('en','te','hi')), prompt text not null, explanation text not null default '',
  primary key(question_id, locale)
);
create table public.question_options (
  id uuid primary key default gen_random_uuid(), question_id uuid not null references public.questions(id) on delete cascade,
  sort_order integer not null check (sort_order > 0), unique(question_id, sort_order), unique(id, question_id)
);
create table public.question_option_translations (
  option_id uuid not null references public.question_options(id) on delete cascade,
  locale text not null check (locale in ('en','te','hi')), text text not null,
  primary key(option_id, locale)
);
create table codelearn_private.question_answer_keys (
  question_id uuid primary key references public.questions(id) on delete cascade,
  correct_option_id uuid not null,
  foreign key(correct_option_id, question_id) references public.question_options(id, question_id) on delete cascade
);
create table public.hints (
  id uuid primary key default gen_random_uuid(), question_id uuid not null references public.questions(id) on delete cascade,
  locale text not null check (locale in ('en','te','hi')), sort_order integer not null default 1, text text not null,
  unique(question_id, locale, sort_order)
);
create table codelearn_private.test_cases (
  id uuid primary key default gen_random_uuid(), question_id uuid not null references public.questions(id) on delete cascade,
  visibility text not null check (visibility in ('known','hidden')), stdin text not null default '', expected_output text not null,
  weight numeric(6,2) not null default 1 check (weight > 0), sort_order integer not null,
  unique(question_id, sort_order)
);

create table public.user_lesson_progress (
  user_id uuid not null references auth.users(id) on delete cascade, lesson_id uuid not null references public.lessons(id) on delete cascade,
  current_level integer not null default 1 check (current_level > 0), status text not null default 'not_started' check (status in ('not_started','in_progress','completed')),
  best_score smallint not null default 0 check (best_score between 0 and 100), started_at timestamptz, completed_at timestamptz,
  updated_at timestamptz not null default now(), primary key(user_id, lesson_id)
);
create table public.user_course_progress (
  user_id uuid not null references auth.users(id) on delete cascade, course_id uuid not null references public.courses(id) on delete cascade,
  status text not null default 'not_started' check (status in ('not_started','in_progress','completed')),
  started_at timestamptz, completed_at timestamptz, updated_at timestamptz not null default now(), primary key(user_id, course_id)
);
create table public.user_module_progress (
  user_id uuid not null references auth.users(id) on delete cascade, module_id uuid not null references public.modules(id) on delete cascade,
  status text not null default 'not_started' check (status in ('not_started','in_progress','completed')),
  started_at timestamptz, completed_at timestamptz, updated_at timestamptz not null default now(), primary key(user_id, module_id)
);
create table public.user_level_progress (
  user_id uuid not null references auth.users(id) on delete cascade, level_id uuid not null references public.lesson_levels(id) on delete cascade,
  status text not null default 'locked' check (status in ('locked','unlocked','in_progress','completed')),
  best_score smallint not null default 0 check (best_score between 0 and 100), attempts integer not null default 0 check (attempts >= 0),
  completed_at timestamptz, updated_at timestamptz not null default now(), primary key(user_id, level_id)
);
comment on column public.user_level_progress.attempts is 'Lifetime count of session starts for this level. The rolling 24-hour cap is computed from practice_sessions; active, completed, and abandoned starts count.';
create table public.practice_sessions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  lesson_id uuid not null references public.lessons(id) on delete cascade, level_id uuid not null references public.lesson_levels(id) on delete restrict,
  status text not null default 'active' check (status in ('active','completed','abandoned')),
  score smallint not null default 0 check (score between 0 and 100), passing_score_snapshot smallint not null check (passing_score_snapshot between 1 and 100),
  completion_result jsonb, started_at timestamptz not null default now(), completed_at timestamptz,
  unique(id, user_id, level_id)
);
comment on column public.practice_sessions.passing_score_snapshot is 'Passing threshold captured at session start. Active-session curriculum guards prevent the level definition or question set changing before the session closes.';
comment on column public.practice_sessions.completion_result is 'Immutable JSON result returned for idempotent repeated finalization requests.';
create table public.question_attempts (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null, level_id uuid not null, question_id uuid not null, selected_option_id uuid not null,
  attempt_number smallint not null check (attempt_number between 1 and 3), is_scored boolean not null,
  is_correct boolean not null, created_at timestamptz not null default now(),
  check (is_scored = (attempt_number = 1)),
  unique(session_id, question_id, attempt_number),
  foreign key(session_id, user_id, level_id) references public.practice_sessions(id, user_id, level_id) on delete cascade,
  foreign key(question_id, level_id) references public.questions(id, level_id) on delete cascade,
  foreign key(selected_option_id, question_id) references public.question_options(id, question_id) on delete restrict
);
comment on column public.question_attempts.is_scored is 'Only attempt_number 1 is score-bearing; later responses are practice feedback and cannot change the session score.';
comment on table public.question_attempts is 'At most three responses per MCQ per session. Attempt 1 alone feeds the immutable question_evaluations score; attempts 2 and 3 are unscored feedback/retry. Session row locks serialize this cap.';
create table public.user_question_progress (
  user_id uuid not null references auth.users(id) on delete cascade, question_id uuid not null references public.questions(id) on delete cascade,
  attempts integer not null default 0 check (attempts >= 0), correct_count integer not null default 0 check (correct_count >= 0), last_seen_at timestamptz,
  primary key(user_id, question_id), check (correct_count <= attempts)
);
create table public.achievements (
  id uuid primary key default gen_random_uuid(), achievement_key text not null unique, definition jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create table public.user_achievements (
  user_id uuid not null references auth.users(id) on delete cascade, achievement_id uuid not null references public.achievements(id) on delete cascade,
  awarded_at timestamptz not null default now(), primary key(user_id, achievement_id)
);

create table public.coding_workspaces (
  id uuid primary key default gen_random_uuid(), user_id uuid not null unique references auth.users(id) on delete cascade,
  preferences jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create table public.coding_projects (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.coding_workspaces(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60), created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.coding_files (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references public.coding_projects(id) on delete cascade,
  path text not null check (char_length(path) between 1 and 240), language text not null check (language in ('c','cpp','python','java')),
  source_code text not null check (octet_length(source_code) <= 100000), created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(project_id, path)
);
create table public.saved_programs (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  lesson_id uuid references public.lessons(id) on delete set null, title text not null check (char_length(title) between 1 and 60),
  language text not null check (language in ('c','cpp','python','java')), source_code text not null check (octet_length(source_code) <= 100000),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.coding_history (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.coding_projects(id) on delete set null, event_type text not null, metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create table public.submissions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null, level_id uuid not null, question_id uuid not null, attempt_number smallint not null check (attempt_number between 1 and 3),
  is_scored boolean not null, language text not null default 'c' check (language in ('c')), source_code text not null check (octet_length(source_code) <= 100000),
  status text not null default 'queued' check (status in ('queued','accepted','wrong_answer','compile_error','runtime_error','time_limit','failed')),
  score smallint not null default 0 check (score between 0 and 100), created_at timestamptz not null default now(),
  check (is_scored = (attempt_number = 1)), unique(session_id, question_id, attempt_number),
  foreign key(session_id, user_id, level_id) references public.practice_sessions(id, user_id, level_id) on delete cascade,
  foreign key(question_id, level_id) references public.questions(id, level_id) on delete restrict
);
comment on table public.submissions is 'At most three code submissions per question per session. Only submission 1 is score-bearing; later submissions cannot alter its evaluation. Session row locks serialize the cap.';
create table public.question_evaluations (
  id uuid primary key default gen_random_uuid(), session_id uuid not null, user_id uuid not null, level_id uuid not null,
  question_id uuid not null, source text not null check (source in ('mcq','compiler')),
  score smallint not null check (score between 0 and 100), passed boolean not null,
  submission_id uuid unique references public.submissions(id) on delete set null, evaluated_at timestamptz not null default now(),
  unique(session_id, question_id),
  foreign key(session_id, user_id, level_id) references public.practice_sessions(id, user_id, level_id) on delete cascade,
  foreign key(question_id, level_id) references public.questions(id, level_id) on delete restrict
);
comment on table public.question_evaluations is 'One authoritative first-response evaluation per question and practice session; both MCQ and trusted compiler evaluations feed the same completion calculation.';
create table public.token_transactions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  amount integer not null check (amount <> 0), reason text not null, source_key text, created_at timestamptz not null default now()
);
create table public.content_versions (
  id uuid primary key default gen_random_uuid(), entity_type text not null, entity_id uuid not null, version integer not null check (version > 0),
  content jsonb not null, created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(), unique(entity_type, entity_id, version)
);

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
create trigger student_profiles_touch_updated_at before update on public.student_profiles
for each row execute function public.touch_updated_at();
create trigger saved_programs_touch_updated_at before update on public.saved_programs
for each row execute function public.touch_updated_at();

-- Publication validation prevents incomplete or untranslated lessons from becoming visible.
create function codelearn_private.assert_lesson_content_complete(p_lesson_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_count integer; v_min integer; v_max integer;
begin
  select count(*) into v_count from public.lesson_translations where lesson_id=p_lesson_id;
  if v_count <> 3 then raise exception using errcode='23514', message='published lesson requires English, Telugu, and Hindi translations'; end if;
  select count(*), min(level_number), max(level_number) into v_count, v_min, v_max from public.lesson_levels where lesson_id=p_lesson_id;
  if v_count = 0 or v_min <> 1 or v_max <> v_count then raise exception using errcode='23514', message='lesson levels must exist and be numbered consecutively from 1'; end if;
  if exists(select 1 from public.lesson_levels ll where ll.lesson_id=p_lesson_id and not exists(select 1 from public.questions q where q.level_id=ll.id)) then
    raise exception using errcode='23514', message='every published level requires at least one question';
  end if;
  if exists(select 1 from public.questions q join public.lesson_levels ll on ll.id=q.level_id
    where ll.lesson_id=p_lesson_id and (select count(*) from public.question_translations qt where qt.question_id=q.id) <> 3) then
    raise exception using errcode='23514', message='every published question requires English, Telugu, and Hindi translations';
  end if;
  if exists(select 1 from public.questions q join public.lesson_levels ll on ll.id=q.level_id
    where ll.lesson_id=p_lesson_id and q.question_type='multiple_choice'
      and ((select count(*) from public.question_options qo where qo.question_id=q.id) < 2
        or not exists(select 1 from codelearn_private.question_answer_keys ak where ak.question_id=q.id))) then
    raise exception using errcode='23514', message='each multiple-choice question requires at least two options and exactly one answer key';
  end if;
  if exists(select 1 from public.questions q join public.lesson_levels ll on ll.id=q.level_id
    where ll.lesson_id=p_lesson_id and q.question_type='code'
      and (exists(select 1 from public.question_options qo where qo.question_id=q.id)
        or exists(select 1 from codelearn_private.question_answer_keys ak where ak.question_id=q.id))) then
    raise exception using errcode='23514', message='coding questions must not use multiple-choice options or answer keys';
  end if;
  if exists(select 1 from public.questions q join public.lesson_levels ll on ll.id=q.level_id
    where ll.lesson_id=p_lesson_id and q.question_type='multiple_choice'
      and exists(select 1 from codelearn_private.test_cases tc where tc.question_id=q.id)) then
    raise exception using errcode='23514', message='test cases cannot be attached to multiple-choice questions';
  end if;
  if exists(
    select 1 from public.questions q join public.lesson_levels ll on ll.id=q.level_id
    where ll.lesson_id=p_lesson_id and q.question_type='code' and (
      (select count(*) from codelearn_private.test_cases tc where tc.question_id=q.id) <> 10
      or (select count(*) from codelearn_private.test_cases tc where tc.question_id=q.id and tc.visibility='known') <> 3
      or (select count(*) from codelearn_private.test_cases tc where tc.question_id=q.id and tc.visibility='hidden') <> 7
      or (select min(sort_order) from codelearn_private.test_cases tc where tc.question_id=q.id) <> 1
      or (select max(sort_order) from codelearn_private.test_cases tc where tc.question_id=q.id) <> 10
      or exists(select 1 from codelearn_private.test_cases tc where tc.question_id=q.id and tc.expected_output is null)
    )
  ) then
    raise exception using errcode='23514', message='each coding question requires exactly 3 known and 7 hidden non-null-output test cases ordered 1 through 10';
  end if;
  if exists(select 1 from public.question_options qo join public.questions q on q.id=qo.question_id join public.lesson_levels ll on ll.id=q.level_id
    where ll.lesson_id=p_lesson_id and (select count(*) from public.question_option_translations ot where ot.option_id=qo.id) <> 3) then
    raise exception using errcode='23514', message='every published option requires English, Telugu, and Hindi translations';
  end if;
  if exists(select 1 from public.hints h join public.questions q on q.id=h.question_id join public.lesson_levels ll on ll.id=q.level_id
    where ll.lesson_id=p_lesson_id group by h.question_id,h.sort_order having count(*) <> 3) then
    raise exception using errcode='23514', message='each supplied hint requires English, Telugu, and Hindi translations';
  end if;
end;
$$;

create function public.guard_lesson_publication() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status='published' then perform codelearn_private.assert_lesson_content_complete(new.id); end if;
  return new;
end;
$$;
create function public.guard_module_publication() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status='published' then
    if (select count(*) from public.module_translations where module_id=new.id) <> 3
      or not exists(select 1 from public.lessons where module_id=new.id)
      or exists(select 1 from public.lessons where module_id=new.id and status <> 'published') then
      raise exception using errcode='23514', message='published module requires all three translations and published lessons';
    end if;
    perform codelearn_private.assert_lesson_content_complete(l.id) from public.lessons l where l.module_id=new.id;
  end if;
  return new;
end;
$$;
create function public.guard_course_publication() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status='published' then
    if (select count(*) from public.course_translations where course_id=new.id) <> 3
      or not exists(select 1 from public.modules where course_id=new.id)
      or exists(select 1 from public.modules where course_id=new.id and status <> 'published') then
      raise exception using errcode='23514', message='published course requires all three translations and published modules';
    end if;
    if exists(select 1 from public.modules m where m.course_id=new.id and
      ((select count(*) from public.module_translations mt where mt.module_id=m.id) <> 3
        or not exists(select 1 from public.lessons l where l.module_id=m.id)
        or exists(select 1 from public.lessons l where l.module_id=m.id and l.status <> 'published'))) then
      raise exception using errcode='23514', message='published course contains an incomplete module';
    end if;
    perform codelearn_private.assert_lesson_content_complete(l.id)
      from public.modules m join public.lessons l on l.module_id=m.id where m.course_id=new.id;
  end if;
  return new;
end;
$$;

-- A published entity must be drafted before it or its content can be edited.
-- This keeps any edits hidden until publication validation runs again.
create function public.guard_published_parent_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_has_active boolean := false; v_parent_status text;
begin
  if tg_op='INSERT' then
    if tg_table_name='modules' then
      select c.status into v_parent_status from public.courses c where c.id=new.course_id for share;
      if v_parent_status='published' then raise exception using errcode='55000', message='draft the parent course before adding a module'; end if;
    elsif tg_table_name='lessons' then
      select m.status into v_parent_status from public.modules m where m.id=new.module_id for share;
      if v_parent_status='published' then raise exception using errcode='55000', message='draft the parent module before adding a lesson'; end if;
    end if;
    return new;
  end if;
  if tg_op='UPDATE' and tg_table_name='modules' then
    perform c.id from public.courses c where c.id in (old.course_id,new.course_id) order by c.id for share;
  elsif tg_op='UPDATE' and tg_table_name='lessons' then
    perform m.id from public.modules m where m.id in (old.module_id,new.module_id) order by m.id for share;
  end if;
  -- Serialize parent edits against session starts, which take a SHARE lock on
  -- the lesson row before reading curriculum and inserting the active session.
  if tg_table_name='courses' then
    perform l.id from public.lessons l join public.modules m on m.id=l.module_id
      where m.course_id=old.id order by l.id for update of l;
    select exists(select 1 from public.practice_sessions ps join public.lessons l on l.id=ps.lesson_id
      join public.modules m on m.id=l.module_id where m.course_id=old.id and ps.status='active') into v_has_active;
  elsif tg_table_name='modules' then
    perform l.id from public.lessons l where l.module_id=old.id order by l.id for update of l;
    select exists(select 1 from public.practice_sessions ps join public.lessons l on l.id=ps.lesson_id
      where l.module_id=old.id and ps.status='active') into v_has_active;
  else
    select exists(select 1 from public.practice_sessions ps where ps.lesson_id=old.id and ps.status='active') into v_has_active;
  end if;
  if v_has_active then
    raise exception using errcode='55000', message='close or abandon active lesson sessions before changing this curriculum record';
  end if;
  if tg_op='DELETE' then
    if old.status='published' then
      raise exception using errcode='55000', message='unpublish this curriculum record before deleting it';
    end if;
    return old;
  end if;
  if tg_op='UPDATE' then
    if old.status='published' and new.status='published' then
      raise exception using errcode='55000', message='move this curriculum record to draft before editing it';
    end if;
    if tg_table_name='modules' and (
      (new.status <> 'published' and exists(select 1 from public.courses c where c.id=new.course_id and c.status='published'))
      or (old.course_id <> new.course_id and exists(select 1 from public.courses c where c.id=old.course_id and c.status='published'))
    ) then
      raise exception using errcode='55000', message='draft the parent course before drafting or moving its module';
    elsif tg_table_name='lessons' and (
      (new.status <> 'published' and exists(select 1 from public.modules m where m.id=new.module_id and m.status='published'))
      or (old.module_id <> new.module_id and exists(select 1 from public.modules m where m.id=old.module_id and m.status='published'))
    ) then
      raise exception using errcode='55000', message='draft the parent module before drafting or moving its lesson';
    end if;
  end if;
  return new;
end;
$$;

-- Resolve content rows to their owning lesson and detect whether that lesson
-- is published. This function is private and used only by a trigger function.
create function codelearn_private.content_row_is_published(p_table_name text, p_row jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_course_id uuid; v_module_id uuid; v_lesson_id uuid; v_question_id uuid; v_option_id uuid; v_published boolean := false;
begin
  if p_table_name='course_translations' then
    select c.status='published' into v_published from public.courses c where c.id=(p_row->>'course_id')::uuid;
  elsif p_table_name='module_translations' then
    select m.status='published' into v_published from public.modules m where m.id=(p_row->>'module_id')::uuid;
  elsif p_table_name='lesson_translations' or p_table_name='lesson_levels' then
    select l.status='published' into v_published from public.lessons l where l.id=(p_row->>'lesson_id')::uuid;
  elsif p_table_name='questions' then
    select l.status='published' into v_published from public.lesson_levels ll join public.lessons l on l.id=ll.lesson_id
      where ll.id=(p_row->>'level_id')::uuid;
  else
    if p_table_name='question_options' or p_table_name='hints' or p_table_name='question_translations'
      or p_table_name='question_answer_keys' or p_table_name='test_cases' then
      v_question_id := (p_row->>'question_id')::uuid;
    elsif p_table_name='question_option_translations' then
      v_option_id := (p_row->>'option_id')::uuid;
      select qo.question_id into v_question_id from public.question_options qo where qo.id=v_option_id;
    else
      raise exception using errcode='22023', message='unsupported curriculum content table';
    end if;
    if v_question_id is not null then
      select l.status='published' into v_published from public.questions q
        join public.lesson_levels ll on ll.id=q.level_id
        join public.lessons l on l.id=ll.lesson_id where q.id=v_question_id;
    end if;
  end if;
  return coalesce(v_published,false);
end;
$$;

-- This lock is the content/session consistency barrier. Session creation holds
-- a SHARE lock on its lesson until it commits; curriculum writes lock the same
-- lesson and fail if a session is already active.
create function codelearn_private.content_row_has_active_session(p_table_name text, p_row jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_lesson_id uuid; v_question_id uuid; v_option_id uuid; v_active boolean := false;
begin
  if p_table_name='course_translations' then
    perform l.id from public.lessons l join public.modules m on m.id=l.module_id
      where m.course_id=(p_row->>'course_id')::uuid order by l.id for update of l;
    select exists(select 1 from public.practice_sessions ps join public.lessons l on l.id=ps.lesson_id
      join public.modules m on m.id=l.module_id where m.course_id=(p_row->>'course_id')::uuid and ps.status='active') into v_active;
  elsif p_table_name='module_translations' then
    perform l.id from public.lessons l where l.module_id=(p_row->>'module_id')::uuid order by l.id for update;
    select exists(select 1 from public.practice_sessions ps join public.lessons l on l.id=ps.lesson_id
      where l.module_id=(p_row->>'module_id')::uuid and ps.status='active') into v_active;
  elsif p_table_name='lesson_translations' or p_table_name='lesson_levels' then
    v_lesson_id := (p_row->>'lesson_id')::uuid;
  elsif p_table_name='questions' then
    select ll.lesson_id into v_lesson_id from public.lesson_levels ll where ll.id=(p_row->>'level_id')::uuid;
  else
    if p_table_name='question_options' or p_table_name='hints' or p_table_name='question_translations'
      or p_table_name='question_answer_keys' or p_table_name='test_cases' then
      v_question_id := (p_row->>'question_id')::uuid;
    elsif p_table_name='question_option_translations' then
      v_option_id := (p_row->>'option_id')::uuid;
      select qo.question_id into v_question_id from public.question_options qo where qo.id=v_option_id;
    else
      raise exception using errcode='22023', message='unsupported curriculum content table';
    end if;
    select ll.lesson_id into v_lesson_id from public.questions q join public.lesson_levels ll on ll.id=q.level_id where q.id=v_question_id;
  end if;
  if v_lesson_id is not null then
    perform l.id from public.lessons l where l.id=v_lesson_id for update;
    select exists(select 1 from public.practice_sessions ps where ps.lesson_id=v_lesson_id and ps.status='active') into v_active;
  end if;
  return coalesce(v_active,false);
end;
$$;

create function public.guard_published_content_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE','DELETE') then
    if codelearn_private.content_row_has_active_session(tg_table_name,to_jsonb(old)) then
      raise exception using errcode='55000', message='close or abandon active lesson sessions before changing lesson content';
    end if;
    if codelearn_private.content_row_is_published(tg_table_name,to_jsonb(old)) then
      raise exception using errcode='55000', message='draft the owning curriculum item before editing or deleting its content';
    end if;
  end if;
  if tg_op in ('INSERT','UPDATE') then
    if codelearn_private.content_row_has_active_session(tg_table_name,to_jsonb(new)) then
      raise exception using errcode='55000', message='close or abandon active lesson sessions before changing lesson content';
    end if;
    if codelearn_private.content_row_is_published(tg_table_name,to_jsonb(new)) then
      raise exception using errcode='55000', message='draft the owning curriculum item before adding or moving content into it';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;

create trigger lesson_publication_guard before insert or update of status on public.lessons
for each row execute function public.guard_lesson_publication();
create trigger module_publication_guard before insert or update of status on public.modules
for each row execute function public.guard_module_publication();
create trigger course_publication_guard before insert or update of status on public.courses
for each row execute function public.guard_course_publication();
create trigger courses_draft_before_edit before insert or update or delete on public.courses
for each row execute function public.guard_published_parent_change();
create trigger modules_draft_before_edit before insert or update or delete on public.modules
for each row execute function public.guard_published_parent_change();
create trigger lessons_draft_before_edit before insert or update or delete on public.lessons
for each row execute function public.guard_published_parent_change();

create trigger course_translations_draft_before_edit before insert or update or delete on public.course_translations
for each row execute function public.guard_published_content_change();
create trigger module_translations_draft_before_edit before insert or update or delete on public.module_translations
for each row execute function public.guard_published_content_change();
create trigger lesson_translations_draft_before_edit before insert or update or delete on public.lesson_translations
for each row execute function public.guard_published_content_change();
create trigger lesson_levels_draft_before_edit before insert or update or delete on public.lesson_levels
for each row execute function public.guard_published_content_change();
create trigger questions_draft_before_edit before insert or update or delete on public.questions
for each row execute function public.guard_published_content_change();
create trigger question_translations_draft_before_edit before insert or update or delete on public.question_translations
for each row execute function public.guard_published_content_change();
create trigger question_options_draft_before_edit before insert or update or delete on public.question_options
for each row execute function public.guard_published_content_change();
create trigger option_translations_draft_before_edit before insert or update or delete on public.question_option_translations
for each row execute function public.guard_published_content_change();
create trigger hints_draft_before_edit before insert or update or delete on public.hints
for each row execute function public.guard_published_content_change();
create trigger answer_keys_draft_before_edit before insert or update or delete on codelearn_private.question_answer_keys
for each row execute function public.guard_published_content_change();
create trigger test_cases_draft_before_edit before insert or update or delete on codelearn_private.test_cases
for each row execute function public.guard_published_content_change();

-- Composite reference ensures a session's level belongs to its lesson.
alter table public.lesson_levels add constraint lesson_levels_id_lesson_unique unique(id, lesson_id);
alter table public.practice_sessions add constraint session_level_matches_lesson foreign key(level_id, lesson_id) references public.lesson_levels(id, lesson_id);

create index modules_course_order_idx on public.modules(course_id, sort_order);
create index lessons_module_order_idx on public.lessons(module_id, sort_order);
create index lessons_published_idx on public.lessons(status, module_id);
create index questions_level_order_idx on public.questions(level_id, sort_order);
create index practice_sessions_user_recent_idx on public.practice_sessions(user_id, started_at desc);
create index practice_sessions_active_lesson_idx on public.practice_sessions(lesson_id) where status='active';
create index question_attempts_session_idx on public.question_attempts(session_id, created_at);
create index question_evaluations_user_lesson_idx on public.question_evaluations(user_id, level_id, evaluated_at desc);
create index progress_user_updated_idx on public.user_lesson_progress(user_id, updated_at desc);
create index coding_projects_workspace_updated_idx on public.coding_projects(workspace_id, updated_at desc);
create index saved_programs_user_updated_idx on public.saved_programs(user_id, updated_at desc);
create index coding_history_user_recent_idx on public.coding_history(user_id, created_at desc);
create index submissions_user_recent_idx on public.submissions(user_id, created_at desc);
create index token_transactions_user_recent_idx on public.token_transactions(user_id, created_at desc);

create function public.handle_new_codelearn_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.student_profiles(user_id) values (new.id) on conflict (user_id) do nothing;
  insert into public.coding_workspaces(user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created_codelearn after insert on auth.users
for each row execute function public.handle_new_codelearn_user();

create function public.start_lesson_session(p_lesson_id uuid, p_level_number integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_level public.lesson_levels; v_progress public.user_lesson_progress; v_session uuid; v_recent_sessions integer; v_module_id uuid; v_course_id uuid;
begin
  -- Three session starts per learner/level/rolling 24 hours; abandoned starts count.
  if v_user is null then raise exception using errcode = '42501', message = 'authentication required'; end if;
  -- Shared lesson lock serializes session snapshots against curriculum edits.
  perform l.id from public.lessons l where l.id=p_lesson_id for share;
  select ll.* into v_level from public.lesson_levels ll
    join public.lessons l on l.id = ll.lesson_id
    join public.modules m on m.id = l.module_id
    join public.courses c on c.id = m.course_id
    where ll.lesson_id = p_lesson_id and ll.level_number = p_level_number
      and l.status = 'published' and m.status = 'published' and c.status = 'published';
  if not found then raise exception using errcode = '22023', message = 'lesson level unavailable'; end if;
  insert into public.user_lesson_progress(user_id, lesson_id, status, current_level, started_at, updated_at)
    values(v_user, p_lesson_id, 'in_progress', 1, now(), now()) on conflict(user_id, lesson_id) do update
    set status = case when public.user_lesson_progress.status = 'completed' then 'completed' else 'in_progress' end,
        started_at = coalesce(public.user_lesson_progress.started_at, now()), updated_at = now();
  select * into v_progress from public.user_lesson_progress where user_id = v_user and lesson_id = p_lesson_id for update;
  if p_level_number <> v_progress.current_level or v_progress.status = 'completed' then
    raise exception using errcode = '42501', message = 'lesson level is locked';
  end if;
  select count(*) into v_recent_sessions from public.practice_sessions
    where user_id=v_user and level_id=v_level.id and started_at >= now() - interval '24 hours';
  if v_recent_sessions >= 3 then
    -- Backend adapter should map P0001 quota errors to HTTP 429.
    raise exception using errcode = 'P0001', message = 'level attempt limit reached; wait until a previous attempt is outside the 24-hour window';
  end if;
  select m.id, m.course_id into v_module_id, v_course_id from public.lessons l
    join public.modules m on m.id=l.module_id where l.id=p_lesson_id;
  insert into public.user_course_progress(user_id,course_id,status,started_at)
    values(v_user,v_course_id,'in_progress',now()) on conflict(user_id,course_id) do update
      set status=case when public.user_course_progress.status='completed' then 'completed' else 'in_progress' end,
          started_at=coalesce(public.user_course_progress.started_at,now()),updated_at=now();
  insert into public.user_module_progress(user_id,module_id,status,started_at)
    values(v_user,v_module_id,'in_progress',now()) on conflict(user_id,module_id) do update
      set status=case when public.user_module_progress.status='completed' then 'completed' else 'in_progress' end,
          started_at=coalesce(public.user_module_progress.started_at,now()),updated_at=now();
  insert into public.user_level_progress(user_id, level_id, status, attempts) values(v_user, v_level.id, 'in_progress', 1)
    on conflict(user_id, level_id) do update set status = 'in_progress', attempts = public.user_level_progress.attempts + 1, updated_at = now();
  insert into public.practice_sessions(user_id, lesson_id, level_id, passing_score_snapshot)
    values(v_user, p_lesson_id, v_level.id, v_level.passing_score) returning id into v_session;
  return jsonb_build_object('id', v_session, 'lessonId', p_lesson_id, 'levelId', v_level.id,
    'levelNumber', p_level_number, 'status', 'active', 'scoredSessionAttemptsPer24Hours', 3);
end;
$$;
comment on function public.start_lesson_session(uuid, integer) is 'Serializes starts on the learner/lesson progress row and limits starts for the current level to three in a rolling 24 hours. SQLSTATE P0001 denotes quota exhaustion and should map to HTTP 429 in the future API.';

create function codelearn_private.complete_level_if_ready(p_user_id uuid, p_session_id uuid, p_finalize boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_session public.practice_sessions; v_question_count integer; v_evaluation_count integer; v_score integer;
  v_passing integer; v_current_level integer; v_max_level integer; v_next integer; v_result jsonb; v_module_id uuid; v_course_id uuid;
begin
  select * into v_session from public.practice_sessions where id=p_session_id and user_id=p_user_id for update;
  if not found then raise exception using errcode='42501', message='student session unavailable'; end if;
  if v_session.status='completed' and p_finalize and v_session.completion_result is not null then
    return v_session.completion_result;
  end if;
  if v_session.status <> 'active' then raise exception using errcode='42501', message='active session unavailable'; end if;
  if not public.lesson_is_fully_published(v_session.lesson_id) then raise exception using errcode='42501', message='lesson is not published'; end if;
  select count(*) into v_question_count from public.questions where level_id=v_session.level_id;
  select count(*) into v_evaluation_count from public.question_evaluations where session_id=p_session_id;
  if v_question_count=0 or v_evaluation_count < v_question_count then
    return jsonb_build_object('readyToFinalize',false,'sessionCompleted',false,'completedQuestions',v_evaluation_count,'totalQuestions',v_question_count);
  end if;
  select floor(avg(score))::integer into v_score from public.question_evaluations where session_id=p_session_id;
  select level_number into v_current_level from public.lesson_levels where id=v_session.level_id;
  v_passing := v_session.passing_score_snapshot;
  if not p_finalize then
    return jsonb_build_object('readyToFinalize',true,'sessionCompleted',false,'levelScore',v_score,
      'passingScore',v_passing,'completedQuestions',v_evaluation_count,'totalQuestions',v_question_count);
  end if;
  v_result := jsonb_build_object('readyToFinalize',true,'sessionCompleted',true,'levelPassed',v_score >= v_passing,
    'levelScore',v_score,'passingScore',v_passing,'completedQuestions',v_evaluation_count,'totalQuestions',v_question_count);
  update public.practice_sessions set status='completed', score=v_score, completed_at=now(), completion_result=v_result where id=p_session_id;
  update public.user_level_progress set status=case when v_score >= v_passing then 'completed' else 'unlocked' end,
    best_score=greatest(best_score,v_score), completed_at=case when v_score >= v_passing then now() else completed_at end, updated_at=now()
    where user_id=p_user_id and level_id=v_session.level_id;
  update public.user_lesson_progress set best_score=greatest(best_score,v_score), updated_at=now()
    where user_id=p_user_id and lesson_id=v_session.lesson_id;
  if v_score >= v_passing then
    select max(level_number) into v_max_level from public.lesson_levels where lesson_id=v_session.lesson_id;
    if v_current_level >= v_max_level then
      update public.user_lesson_progress set status='completed', completed_at=now(), updated_at=now()
        where user_id=p_user_id and lesson_id=v_session.lesson_id;
      select m.id,m.course_id into v_module_id,v_course_id from public.lessons l join public.modules m on m.id=l.module_id where l.id=v_session.lesson_id;
      insert into public.user_module_progress(user_id,module_id,status,started_at,completed_at)
        values(p_user_id,v_module_id,'in_progress',now(),null) on conflict(user_id,module_id) do nothing;
      update public.user_module_progress ump set status=case when not exists(
          select 1 from public.lessons sibling left join public.user_lesson_progress ulp
            on ulp.lesson_id=sibling.id and ulp.user_id=p_user_id
          where sibling.module_id=v_module_id and coalesce(ulp.status,'not_started') <> 'completed'
        ) then 'completed' else 'in_progress' end,
        completed_at=case when not exists(
          select 1 from public.lessons sibling left join public.user_lesson_progress ulp
            on ulp.lesson_id=sibling.id and ulp.user_id=p_user_id
          where sibling.module_id=v_module_id and coalesce(ulp.status,'not_started') <> 'completed'
        ) then now() else null end, updated_at=now()
        where ump.user_id=p_user_id and ump.module_id=v_module_id;
      insert into public.user_course_progress(user_id,course_id,status,started_at,completed_at)
        values(p_user_id,v_course_id,'in_progress',now(),null) on conflict(user_id,course_id) do nothing;
      update public.user_course_progress ucp set status=case when not exists(
          select 1 from public.modules sibling left join public.user_module_progress ump
            on ump.module_id=sibling.id and ump.user_id=p_user_id
          where sibling.course_id=v_course_id and coalesce(ump.status,'not_started') <> 'completed'
        ) then 'completed' else 'in_progress' end,
        completed_at=case when not exists(
          select 1 from public.modules sibling left join public.user_module_progress ump
            on ump.module_id=sibling.id and ump.user_id=p_user_id
          where sibling.course_id=v_course_id and coalesce(ump.status,'not_started') <> 'completed'
        ) then now() else null end, updated_at=now()
        where ucp.user_id=p_user_id and ucp.course_id=v_course_id;
    else
      v_next := v_current_level + 1;
      update public.user_lesson_progress set current_level=v_next, status='in_progress', completed_at=null, updated_at=now()
        where user_id=p_user_id and lesson_id=v_session.lesson_id;
      insert into public.user_level_progress(user_id, level_id, status)
        select p_user_id, next_level.id, 'unlocked' from public.lesson_levels next_level
        where next_level.lesson_id=v_session.lesson_id and next_level.level_number=v_next
        on conflict(user_id,level_id) do update set status='unlocked', updated_at=now();
    end if;
  end if;
  return v_result;
end;
$$;

create function public.submit_question_attempt(p_session_id uuid, p_question_id uuid, p_selected_option_id uuid, p_locale text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_session public.practice_sessions; v_correct boolean; v_attempt_number integer; v_scored boolean;
  v_explanation text; v_evaluation jsonb; v_level_id uuid;
begin
  if v_user is null then raise exception using errcode='42501', message='authentication required'; end if;
  if p_locale is null or p_locale not in ('en','te','hi') then raise exception using errcode='22023', message='unsupported locale'; end if;
  select * into v_session from public.practice_sessions where id=p_session_id and user_id=v_user for update;
  if not found or v_session.status <> 'active' then raise exception using errcode='42501', message='active session unavailable'; end if;
  if not public.lesson_is_fully_published(v_session.lesson_id) then raise exception using errcode='42501', message='lesson is not published'; end if;
  v_level_id := v_session.level_id;
  if not exists(select 1 from public.questions q where q.id=p_question_id and q.level_id=v_level_id and q.question_type='multiple_choice') then
    raise exception using errcode='22023', message='question is not a multiple-choice question in this session level';
  end if;
  if not exists(select 1 from public.question_options qo where qo.id=p_selected_option_id and qo.question_id=p_question_id) then
    raise exception using errcode='22023', message='option does not belong to question';
  end if;
  select count(*)+1 into v_attempt_number from public.question_attempts where session_id=p_session_id and question_id=p_question_id;
  if v_attempt_number > 3 then raise exception using errcode='P0001', message='maximum three responses per question in this session'; end if;
  v_scored := v_attempt_number=1;
  select (ak.correct_option_id=p_selected_option_id) into v_correct from codelearn_private.question_answer_keys ak where ak.question_id=p_question_id;
  if v_correct is null then raise exception using errcode='23514', message='answer key missing for published question'; end if;
  insert into public.question_attempts(user_id,session_id,level_id,question_id,selected_option_id,attempt_number,is_scored,is_correct)
    values(v_user,p_session_id,v_level_id,p_question_id,p_selected_option_id,v_attempt_number,v_scored,v_correct);
  insert into public.user_question_progress(user_id,question_id,attempts,correct_count,last_seen_at)
    values(v_user,p_question_id,1,case when v_correct then 1 else 0 end,now())
    on conflict(user_id,question_id) do update set attempts=public.user_question_progress.attempts+1,
      correct_count=public.user_question_progress.correct_count+case when v_correct then 1 else 0 end,last_seen_at=now();
  if v_scored then
    insert into public.question_evaluations(session_id,user_id,level_id,question_id,source,score,passed)
      values(p_session_id,v_user,v_level_id,p_question_id,'mcq',case when v_correct then 100 else 0 end,v_correct)
      on conflict(session_id,question_id) do nothing;
  end if;
  select qt.explanation into v_explanation from public.question_translations qt where qt.question_id=p_question_id and qt.locale=p_locale;
  v_evaluation := codelearn_private.complete_level_if_ready(v_user,p_session_id,false);
  return jsonb_build_object('correct',v_correct,'scoredAttempt',v_scored,'attemptNumber',v_attempt_number,
    'explanation',coalesce(v_explanation,''),'evaluation',v_evaluation);
end;
$$;
comment on function public.submit_question_attempt(uuid, uuid, uuid, text) is 'The first response is the sole score-bearing attempt; at most two unscored retries are allowed. SQLSTATE P0001 denotes retry-cap exhaustion; the API should map it to HTTP 429.';

-- Session completion is explicit so learners can use capped, unscored retries
-- after every first response has been recorded.
create function public.finalize_practice_session(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_session public.practice_sessions; v_result jsonb;
begin
  if v_user is null then raise exception using errcode='42501', message='authentication required'; end if;
  select * into v_session from public.practice_sessions where id=p_session_id and user_id=v_user for update;
  if not found then raise exception using errcode='42501', message='student session unavailable'; end if;
  if v_session.status='completed' then
    if v_session.completion_result is null then raise exception using errcode='23514', message='completed session is missing its stored result'; end if;
    return v_session.completion_result;
  end if;
  if v_session.status <> 'active' then raise exception using errcode='42501', message='active student session unavailable'; end if;
  if not public.lesson_is_fully_published(v_session.lesson_id) then raise exception using errcode='42501', message='lesson is not published'; end if;
  v_result := codelearn_private.complete_level_if_ready(v_user,p_session_id,true);
  if coalesce((v_result->>'readyToFinalize')::boolean,false)=false then
    raise exception using errcode='22023', message='all session questions require a first evaluation before finalization';
  end if;
  return v_result;
end;
$$;
comment on function public.finalize_practice_session(uuid) is 'Finalizes only after every question in the active session has one authoritative first evaluation. The score cannot be changed after finalization.';

create function public.abandon_practice_session(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_session public.practice_sessions;
begin
  if v_user is null then raise exception using errcode='42501', message='authentication required'; end if;
  select * into v_session from public.practice_sessions where id=p_session_id and user_id=v_user for update;
  if not found then raise exception using errcode='42501', message='student session unavailable'; end if;
  if v_session.status='completed' then raise exception using errcode='55000', message='completed sessions cannot be abandoned'; end if;
  if v_session.status='active' then
    update public.practice_sessions set status='abandoned', completed_at=now() where id=p_session_id;
  end if;
  return jsonb_build_object('id',p_session_id,'status','abandoned');
end;
$$;
comment on function public.abandon_practice_session(uuid) is 'Allows only the authenticated session owner to close an unfinished session. Abandonment never records a score or unlocks a level.';

-- Store bounded code for a future isolated evaluator. This RPC only queues; it
-- never executes source or reports a fabricated result.
create function public.queue_code_submission(p_session_id uuid, p_question_id uuid, p_language text, p_source_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_session public.practice_sessions; v_attempt integer; v_submission uuid;
begin
  if v_user is null then raise exception using errcode='42501', message='authentication required'; end if;
  if p_session_id is null or p_question_id is null or p_language is distinct from 'c' or p_source_code is null or length(btrim(p_source_code))=0 or octet_length(p_source_code)>100000 then
    raise exception using errcode='22023', message='code submission is invalid';
  end if;
  select * into v_session from public.practice_sessions where id=p_session_id and user_id=v_user for update;
  if not found or v_session.status <> 'active' then raise exception using errcode='42501', message='active student session unavailable'; end if;
  if not public.lesson_is_fully_published(v_session.lesson_id) then raise exception using errcode='42501', message='lesson is not published'; end if;
  if not exists(select 1 from public.questions q where q.id=p_question_id and q.level_id=v_session.level_id and q.question_type='code') then
    raise exception using errcode='22023', message='question is not a coding question in this session level';
  end if;
  select coalesce(max(attempt_number),0)+1 into v_attempt from public.submissions where session_id=p_session_id and question_id=p_question_id;
  if v_attempt > 3 then raise exception using errcode='P0001', message='maximum three code submissions per question in this session'; end if;
  insert into public.submissions(user_id,session_id,level_id,question_id,attempt_number,is_scored,language,source_code,status,score)
    values(v_user,p_session_id,v_session.level_id,p_question_id,v_attempt,v_attempt=1,p_language,p_source_code,'queued',0)
    returning id into v_submission;
  return jsonb_build_object('submissionId',v_submission,'attemptNumber',v_attempt,'status','queued','evaluationAvailable',false);
end;
$$;
comment on function public.queue_code_submission(uuid, uuid, text, text) is 'Authenticated bounded storage only; does not execute code. First of at most three attempts is score-bearing when a trusted evaluator is later configured.';

-- Future compiler-only entry point. It updates an existing queued record and
-- accepts results only from the trusted server role; it never returns tests.
create function public.record_compiler_evaluation(p_user_id uuid, p_submission_id uuid, p_score smallint, p_result text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_session public.practice_sessions; v_submission public.submissions; v_evaluation public.question_evaluations;
  v_passing integer; v_passed boolean; v_completion jsonb;
begin
  if p_user_id is null or p_submission_id is null or p_score is null or p_score not between 0 and 100
    or p_result is null or p_result not in ('accepted','wrong_answer','compile_error','runtime_error','time_limit','failed') then
    raise exception using errcode='22023', message='compiler evaluation result is invalid';
  end if;
  select * into v_submission from public.submissions where id=p_submission_id and user_id=p_user_id for update;
  if not found then raise exception using errcode='42501', message='queued submission unavailable'; end if;
  if v_submission.status <> 'queued' then
    if v_submission.is_scored then
      select * into v_evaluation from public.question_evaluations where submission_id=p_submission_id;
      if not found then raise exception using errcode='42501', message='queued submission unavailable'; end if;
    end if;
    return jsonb_build_object('submissionId',p_submission_id,'scoredAttempt',v_submission.is_scored,
      'result',v_submission.status,'score',v_submission.score,'passed',coalesce(v_evaluation.passed,false),'alreadyEvaluated',true);
  end if;
  select * into v_session from public.practice_sessions where id=v_submission.session_id and user_id=p_user_id for update;
  if not found or v_session.status <> 'active' or v_session.level_id <> v_submission.level_id then raise exception using errcode='42501', message='active student session unavailable'; end if;
  if not public.lesson_is_fully_published(v_session.lesson_id) then raise exception using errcode='42501', message='lesson is not published'; end if;
  if not exists(select 1 from public.questions q where q.id=v_submission.question_id and q.level_id=v_submission.level_id and q.question_type='code') then
    raise exception using errcode='22023', message='submission is not for a coding question';
  end if;
  select passing_score into v_passing from public.lesson_levels where id=v_submission.level_id;
  v_passed := p_result='accepted' and p_score>=v_passing;
  update public.submissions set status=p_result,score=p_score where id=p_submission_id;
  if v_submission.is_scored then
    insert into public.question_evaluations(session_id,user_id,level_id,question_id,source,score,passed,submission_id)
      values(v_submission.session_id,p_user_id,v_submission.level_id,v_submission.question_id,'compiler',p_score,v_passed,p_submission_id);
  end if;
  v_completion := codelearn_private.complete_level_if_ready(p_user_id,v_submission.session_id,false);
  return jsonb_build_object('submissionId',p_submission_id,'scoredAttempt',v_submission.is_scored,'result',p_result,'score',p_score,'passed',v_passed,'evaluation',v_completion);
end;
$$;
comment on function public.record_compiler_evaluation(uuid, uuid, smallint, text) is 'Callable only by service_role. Trusted compiler results update a queued submission idempotently; at most the first attempt contributes to score.';

-- Admin checks are tied to the verified caller identity and cannot accept a
-- browser-supplied user ID or role.
create function public.is_codelearn_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.admin_users au where au.user_id=auth.uid() and au.role in ('content_admin','platform_admin'));
$$;

create function public.is_codelearn_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.admin_users au where au.user_id=auth.uid() and au.role='platform_admin');
$$;

create function public.admin_set_curriculum_status(p_entity_type text, p_entity_id uuid, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_old_status text; v_version integer; v_table text;
begin
  if v_actor is null or not public.is_codelearn_admin() then raise exception using errcode='42501', message='administrator access required'; end if;
  if p_entity_id is null or p_status not in ('draft','published','archived') then
    raise exception using errcode='22023', message='curriculum status request is invalid';
  end if;
  case p_entity_type
    when 'course' then
      select status into v_old_status from public.courses where id=p_entity_id for update;
      if not found then raise exception using errcode='P0002', message='course not found'; end if;
      update public.courses set status=p_status,updated_at=now() where id=p_entity_id;
      v_table := 'course_status';
    when 'module' then
      select status into v_old_status from public.modules where id=p_entity_id for update;
      if not found then raise exception using errcode='P0002', message='module not found'; end if;
      update public.modules set status=p_status where id=p_entity_id;
      v_table := 'module_status';
    when 'lesson' then
      select status into v_old_status from public.lessons where id=p_entity_id for update;
      if not found then raise exception using errcode='P0002', message='lesson not found'; end if;
      update public.lessons set status=p_status where id=p_entity_id;
      v_table := 'lesson_status';
    else raise exception using errcode='22023', message='unsupported curriculum entity type';
  end case;
  if v_old_status is distinct from p_status then
    select coalesce(max(version),0)+1 into v_version from public.content_versions where entity_type=v_table and entity_id=p_entity_id;
    insert into public.content_versions(entity_type,entity_id,version,content,created_by)
      values(v_table,p_entity_id,v_version,jsonb_build_object('fromStatus',v_old_status,'toStatus',p_status),v_actor);
  end if;
  return jsonb_build_object('entityType',p_entity_type,'entityId',p_entity_id,'status',p_status);
end;
$$;

create function public.capture_curriculum_translation_version() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_row jsonb := to_jsonb(new); v_entity_id uuid; v_type text; v_version integer; v_id_field text;
begin
  v_id_field := case tg_table_name
    when 'course_translations' then 'course_id'
    when 'module_translations' then 'module_id'
    when 'lesson_translations' then 'lesson_id'
    when 'question_translations' then 'question_id'
    when 'question_option_translations' then 'option_id'
    when 'hints' then 'question_id'
    else null end;
  if v_id_field is null then raise exception using errcode='22023', message='unsupported content version source'; end if;
  v_entity_id := (v_row->>v_id_field)::uuid;
  v_type := tg_table_name || '_translation';
  perform pg_advisory_xact_lock(hashtextextended(v_type || ':' || v_entity_id::text,0));
  select coalesce(max(version),0)+1 into v_version from public.content_versions where entity_type=v_type and entity_id=v_entity_id;
  insert into public.content_versions(entity_type,entity_id,version,content,created_by)
    values(v_type,v_entity_id,v_version,jsonb_build_object('locale',v_row->'locale','record',v_row),auth.uid());
  return new;
end;
$$;
create trigger course_translation_version after update on public.course_translations for each row execute function public.capture_curriculum_translation_version();
create trigger module_translation_version after update on public.module_translations for each row execute function public.capture_curriculum_translation_version();
create trigger lesson_translation_version after update on public.lesson_translations for each row execute function public.capture_curriculum_translation_version();
create trigger question_translation_version after update on public.question_translations for each row execute function public.capture_curriculum_translation_version();
create trigger option_translation_version after update on public.question_option_translations for each row execute function public.capture_curriculum_translation_version();
create trigger hint_translation_version after update on public.hints for each row execute function public.capture_curriculum_translation_version();

-- SECURITY DEFINER functions use a fixed trusted owner, and clients cannot invoke
-- internal helpers or publication triggers directly. The compiler RPC is service-only.
alter function codelearn_private.assert_lesson_content_complete(uuid) owner to postgres;
alter function public.guard_lesson_publication() owner to postgres;
alter function public.guard_module_publication() owner to postgres;
alter function public.guard_course_publication() owner to postgres;
alter function public.guard_published_parent_change() owner to postgres;
alter function codelearn_private.content_row_is_published(text, jsonb) owner to postgres;
alter function codelearn_private.content_row_has_active_session(text, jsonb) owner to postgres;
alter function public.guard_published_content_change() owner to postgres;
alter function public.handle_new_codelearn_user() owner to postgres;
alter function public.start_lesson_session(uuid, integer) owner to postgres;
alter function codelearn_private.complete_level_if_ready(uuid, uuid, boolean) owner to postgres;
alter function public.submit_question_attempt(uuid, uuid, uuid, text) owner to postgres;
alter function public.finalize_practice_session(uuid) owner to postgres;
alter function public.abandon_practice_session(uuid) owner to postgres;
alter function public.queue_code_submission(uuid, uuid, text, text) owner to postgres;
alter function public.record_compiler_evaluation(uuid, uuid, smallint, text) owner to postgres;
alter function public.is_codelearn_admin() owner to postgres;
alter function public.is_codelearn_platform_admin() owner to postgres;
alter function public.admin_set_curriculum_status(text, uuid, text) owner to postgres;
alter function public.capture_curriculum_translation_version() owner to postgres;

-- Do not let client roles read answer keys or hidden test cases.
revoke all on schema codelearn_private from public, anon, authenticated, service_role;
revoke all on all tables in schema codelearn_private from public, anon, authenticated, service_role;
revoke all on function codelearn_private.assert_lesson_content_complete(uuid) from public, anon, authenticated, service_role;
revoke all on function codelearn_private.content_row_is_published(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function codelearn_private.content_row_has_active_session(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function codelearn_private.complete_level_if_ready(uuid, uuid, boolean) from public, anon, authenticated, service_role;
do $$ declare t text; begin
  foreach t in array array['student_profiles','admin_users','courses','course_translations','modules','module_translations','lessons','lesson_translations','lesson_levels','questions','question_translations','question_options','question_option_translations','hints','user_lesson_progress','user_course_progress','user_module_progress','user_level_progress','practice_sessions','question_attempts','question_evaluations','user_question_progress','achievements','user_achievements','coding_workspaces','coding_projects','coding_files','saved_programs','coding_history','submissions','token_transactions','content_versions'] loop
    execute format('revoke all privileges on table public.%I from anon, authenticated', t);
  end loop;
end $$;
revoke all on function public.handle_new_codelearn_user() from public, anon, authenticated, service_role;
revoke all on function public.touch_updated_at() from public, anon, authenticated, service_role;
revoke all on function public.guard_lesson_publication() from public, anon, authenticated, service_role;
revoke all on function public.guard_module_publication() from public, anon, authenticated, service_role;
revoke all on function public.guard_course_publication() from public, anon, authenticated, service_role;
revoke all on function public.guard_published_parent_change() from public, anon, authenticated, service_role;
revoke all on function public.guard_published_content_change() from public, anon, authenticated, service_role;
revoke all on function public.start_lesson_session(uuid, integer) from public, anon, authenticated;
revoke all on function public.submit_question_attempt(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.finalize_practice_session(uuid) from public, anon, authenticated, service_role;
revoke all on function public.abandon_practice_session(uuid) from public, anon, authenticated, service_role;
revoke all on function public.queue_code_submission(uuid, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.record_compiler_evaluation(uuid, uuid, smallint, text) from public, anon, authenticated, service_role;
revoke all on function public.is_codelearn_admin() from public, anon, authenticated, service_role;
revoke all on function public.is_codelearn_platform_admin() from public, anon, authenticated, service_role;
revoke all on function public.admin_set_curriculum_status(text, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.capture_curriculum_translation_version() from public, anon, authenticated, service_role;
grant execute on function public.start_lesson_session(uuid, integer) to authenticated;
grant execute on function public.submit_question_attempt(uuid, uuid, uuid, text) to authenticated;
grant execute on function public.finalize_practice_session(uuid) to authenticated;
grant execute on function public.abandon_practice_session(uuid) to authenticated;
grant execute on function public.queue_code_submission(uuid, uuid, text, text) to authenticated;
grant execute on function public.record_compiler_evaluation(uuid, uuid, smallint, text) to service_role;
grant execute on function public.is_codelearn_admin() to authenticated;
grant execute on function public.is_codelearn_platform_admin() to authenticated;
grant execute on function public.admin_set_curriculum_status(text, uuid, text) to authenticated;

-- Safe read-only predicate used by student-facing policies; it requires every
-- ancestor in the course -> module -> lesson chain to be published.
create function public.lesson_is_fully_published(p_lesson_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists(
    select 1 from public.lessons l
    join public.modules m on m.id=l.module_id
    join public.courses c on c.id=m.course_id
    where l.id=p_lesson_id and l.status='published' and m.status='published' and c.status='published'
  );
$$;
revoke all on function public.lesson_is_fully_published(uuid) from public, anon, authenticated, service_role;
grant execute on function public.lesson_is_fully_published(uuid) to authenticated;

-- RLS + least-privilege row ownership. Published curriculum requires authentication.
do $$ declare t text; begin
  foreach t in array array['student_profiles','admin_users','courses','course_translations','modules','module_translations','lessons','lesson_translations','lesson_levels','questions','question_translations','question_options','question_option_translations','hints','user_lesson_progress','user_course_progress','user_module_progress','user_level_progress','practice_sessions','question_attempts','question_evaluations','user_question_progress','achievements','user_achievements','coding_workspaces','coding_projects','coding_files','saved_programs','coding_history','submissions','token_transactions','content_versions'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

grant select on public.student_profiles to authenticated;
grant select on public.admin_users to authenticated;
grant update(display_name, preferred_locale) on public.student_profiles to authenticated;
create policy profile_self_read on public.student_profiles for select to authenticated using (user_id = (select auth.uid()));
create policy profile_self_update on public.student_profiles for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy admin_self_read on public.admin_users for select to authenticated using (user_id = (select auth.uid()));

-- Admin reads include drafts, but never answer keys or hidden test cases.
-- Only platform administrators can inspect student profile/progress records.
grant select on public.content_versions to authenticated;
create policy admin_curriculum_read on public.courses for select to authenticated using (public.is_codelearn_admin());
create policy admin_course_translation_read on public.course_translations for select to authenticated using (public.is_codelearn_admin());
create policy admin_module_read on public.modules for select to authenticated using (public.is_codelearn_admin());
create policy admin_module_translation_read on public.module_translations for select to authenticated using (public.is_codelearn_admin());
create policy admin_lesson_read on public.lessons for select to authenticated using (public.is_codelearn_admin());
create policy admin_lesson_translation_read on public.lesson_translations for select to authenticated using (public.is_codelearn_admin());
create policy admin_level_read on public.lesson_levels for select to authenticated using (public.is_codelearn_admin());
create policy admin_question_read on public.questions for select to authenticated using (public.is_codelearn_admin());
create policy admin_question_translation_read on public.question_translations for select to authenticated using (public.is_codelearn_admin());
create policy admin_option_read on public.question_options for select to authenticated using (public.is_codelearn_admin());
create policy admin_option_translation_read on public.question_option_translations for select to authenticated using (public.is_codelearn_admin());
create policy admin_hint_read on public.hints for select to authenticated using (public.is_codelearn_admin());
create policy admin_content_version_read on public.content_versions for select to authenticated using (public.is_codelearn_admin());

create policy platform_admin_profile_read on public.student_profiles for select to authenticated using (public.is_codelearn_platform_admin());
create policy platform_admin_course_progress_read on public.user_course_progress for select to authenticated using (public.is_codelearn_platform_admin());
create policy platform_admin_module_progress_read on public.user_module_progress for select to authenticated using (public.is_codelearn_platform_admin());
create policy platform_admin_lesson_progress_read on public.user_lesson_progress for select to authenticated using (public.is_codelearn_platform_admin());
create policy platform_admin_level_progress_read on public.user_level_progress for select to authenticated using (public.is_codelearn_platform_admin());
create policy platform_admin_session_read on public.practice_sessions for select to authenticated using (public.is_codelearn_platform_admin());
create policy platform_admin_question_progress_read on public.user_question_progress for select to authenticated using (public.is_codelearn_platform_admin());
create policy platform_admin_question_attempt_read on public.question_attempts for select to authenticated using (public.is_codelearn_platform_admin());
create policy platform_admin_evaluation_read on public.question_evaluations for select to authenticated using (public.is_codelearn_platform_admin());
create policy platform_admin_achievement_read on public.user_achievements for select to authenticated using (public.is_codelearn_platform_admin());

-- Content admins can edit translated display content only. Identity, ordering,
-- answer keys, test cases, and row creation/deletion remain outside these APIs.
grant update(title, description) on public.course_translations to authenticated;
grant update(title, description) on public.module_translations to authenticated;
grant update(title, content, content_version, updated_at) on public.lesson_translations to authenticated;
grant update(prompt, explanation) on public.question_translations to authenticated;
grant update(text) on public.question_option_translations, public.hints to authenticated;
create policy admin_course_translation_update on public.course_translations for update to authenticated using (public.is_codelearn_admin()) with check (public.is_codelearn_admin());
create policy admin_module_translation_update on public.module_translations for update to authenticated using (public.is_codelearn_admin()) with check (public.is_codelearn_admin());
create policy admin_lesson_translation_update on public.lesson_translations for update to authenticated using (public.is_codelearn_admin()) with check (public.is_codelearn_admin());
create policy admin_question_translation_update on public.question_translations for update to authenticated using (public.is_codelearn_admin()) with check (public.is_codelearn_admin());
create policy admin_option_translation_update on public.question_option_translations for update to authenticated using (public.is_codelearn_admin()) with check (public.is_codelearn_admin());
create policy admin_hint_update on public.hints for update to authenticated using (public.is_codelearn_admin()) with check (public.is_codelearn_admin());

grant select on public.courses, public.course_translations, public.modules, public.module_translations, public.lessons, public.lesson_translations, public.lesson_levels,
  public.questions, public.question_translations, public.question_options, public.question_option_translations, public.hints to authenticated;
grant select on public.achievements to anon, authenticated;
create policy published_courses_read on public.courses for select to authenticated using (status = 'published');
create policy published_course_text_read on public.course_translations for select to authenticated using (exists(select 1 from public.courses c where c.id=course_id and c.status='published'));
create policy published_modules_read on public.modules for select to authenticated using (status = 'published' and exists(select 1 from public.courses c where c.id = course_id and c.status = 'published'));
create policy published_module_text_read on public.module_translations for select to authenticated using (exists(select 1 from public.modules m join public.courses c on c.id=m.course_id where m.id=module_id and m.status='published' and c.status='published'));
create policy published_lessons_read on public.lessons for select to authenticated using (status = 'published' and exists(select 1 from public.modules m join public.courses c on c.id=m.course_id where m.id=module_id and m.status='published' and c.status='published'));
create policy published_lesson_text_read on public.lesson_translations for select to authenticated using (public.lesson_is_fully_published(lesson_id));
create policy published_levels_read on public.lesson_levels for select to authenticated using (public.lesson_is_fully_published(lesson_id));
create policy published_questions_read on public.questions for select to authenticated using (exists(select 1 from public.lesson_levels ll where ll.id=level_id and public.lesson_is_fully_published(ll.lesson_id)));
create policy published_question_text_read on public.question_translations for select to authenticated using (exists(select 1 from public.questions q join public.lesson_levels ll on ll.id=q.level_id where q.id=question_id and public.lesson_is_fully_published(ll.lesson_id)));
create policy published_options_read on public.question_options for select to authenticated using (exists(select 1 from public.questions q join public.lesson_levels ll on ll.id=q.level_id where q.id=question_id and public.lesson_is_fully_published(ll.lesson_id)));
create policy published_option_text_read on public.question_option_translations for select to authenticated using (exists(select 1 from public.question_options qo join public.questions q on q.id=qo.question_id join public.lesson_levels ll on ll.id=q.level_id where qo.id=option_id and public.lesson_is_fully_published(ll.lesson_id)));
create policy published_hints_read on public.hints for select to authenticated using (exists(select 1 from public.questions q join public.lesson_levels ll on ll.id=q.level_id where q.id=question_id and public.lesson_is_fully_published(ll.lesson_id)));
create policy published_achievements_read on public.achievements for select to anon, authenticated using (true);

grant select on public.user_lesson_progress, public.user_level_progress, public.practice_sessions,
  public.user_question_progress, public.user_achievements, public.coding_workspaces, public.coding_projects, public.coding_files,
  public.saved_programs, public.coding_history, public.submissions, public.token_transactions to authenticated;
grant select on public.user_course_progress, public.user_module_progress to authenticated;
grant insert on public.coding_projects to authenticated;
grant select, insert, update, delete on public.coding_files, public.saved_programs to authenticated;
create policy lesson_progress_self_read on public.user_lesson_progress for select to authenticated using (user_id=(select auth.uid()));
create policy course_progress_self_read on public.user_course_progress for select to authenticated using (user_id=(select auth.uid()));
create policy module_progress_self_read on public.user_module_progress for select to authenticated using (user_id=(select auth.uid()));
create policy level_progress_self_read on public.user_level_progress for select to authenticated using (user_id=(select auth.uid()));
create policy sessions_self_read on public.practice_sessions for select to authenticated using (user_id=(select auth.uid()));
-- Raw attempt rows include correctness and are intentionally not selectable by students.
create policy question_progress_self_read on public.user_question_progress for select to authenticated using (user_id=(select auth.uid()));
create policy achievements_self_read on public.user_achievements for select to authenticated using (user_id=(select auth.uid()));
create policy workspace_self_read on public.coding_workspaces for select to authenticated using (user_id=(select auth.uid()));
create policy project_owner_read on public.coding_projects for select to authenticated using (exists(select 1 from public.coding_workspaces w where w.id=workspace_id and w.user_id=(select auth.uid())));
create policy project_owner_create on public.coding_projects for insert to authenticated with check (exists(select 1 from public.coding_workspaces w where w.id=workspace_id and w.user_id=(select auth.uid())));
create policy file_owner_all on public.coding_files for all to authenticated using (exists(select 1 from public.coding_projects p join public.coding_workspaces w on w.id=p.workspace_id where p.id=project_id and w.user_id=(select auth.uid()))) with check (exists(select 1 from public.coding_projects p join public.coding_workspaces w on w.id=p.workspace_id where p.id=project_id and w.user_id=(select auth.uid())));
create policy saved_program_owner_all on public.saved_programs for all to authenticated using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
create policy history_owner_read on public.coding_history for select to authenticated using (user_id=(select auth.uid()));
create policy submissions_owner_read on public.submissions for select to authenticated using (user_id=(select auth.uid()));
create policy token_owner_read on public.token_transactions for select to authenticated using (user_id=(select auth.uid()));

commit;
