alter table public.sessions
  add column if not exists selected_chapters jsonb not null default '[]'::jsonb;

update public.sessions
set selected_chapters = jsonb_build_array(
  jsonb_build_object(
    'subject_id', subject_id,
    'chapter_id', chapter_id
  )
)
where selected_chapters = '[]'::jsonb
  and subject_id is not null
  and chapter_id is not null;

alter table public.attempts
  add column if not exists subject_id text,
  add column if not exists chapter_id text;

update public.attempts as attempt
set subject_id = session.subject_id,
    chapter_id = session.chapter_id
from public.sessions as session
where session.id = attempt.session_id
  and attempt.subject_id is null
  and attempt.chapter_id is null;

create index if not exists attempts_user_chapter_idx
  on public.attempts (user_id, subject_id, chapter_id);

alter table public.session_weak_topics
  add column if not exists subject_id text,
  add column if not exists chapter_id text;

update public.session_weak_topics as topic
set subject_id = coalesce(topic.subject_id, session.subject_id, ''),
    chapter_id = coalesce(topic.chapter_id, session.chapter_id, '')
from public.sessions as session
where session.id = topic.session_id;

update public.session_weak_topics
set subject_id = coalesce(subject_id, ''),
    chapter_id = coalesce(chapter_id, '');

alter table public.session_weak_topics
  alter column subject_id set not null,
  alter column chapter_id set not null;

alter table public.session_weak_topics
  drop constraint if exists session_weak_topics_pkey;
alter table public.session_weak_topics
  add constraint session_weak_topics_pkey
  primary key (session_id, subject_id, chapter_id, topic_id);

alter table public.attempts
  drop constraint if exists attempts_chapter_pair_check,
  drop constraint if exists attempts_chapter_required_check;
alter table public.attempts
  add constraint attempts_chapter_pair_check check (
    (subject_id is null) = (chapter_id is null)
  ),
  add constraint attempts_chapter_required_check check (
    result = 'wrong_question'
    or (subject_id is not null and chapter_id is not null)
  );

create or replace function public.validate_attempt_chapter()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_subject_id text;
  v_chapter_id text;
  v_selected_chapters jsonb;
begin
  select sessions.subject_id, sessions.chapter_id, sessions.selected_chapters
    into v_subject_id, v_chapter_id, v_selected_chapters
  from public.sessions
  where sessions.id = new.session_id
    and sessions.user_id = new.user_id;

  if new.result <> 'wrong_question'
    and new.subject_id is null
    and new.chapter_id is null
  then
    new.subject_id := v_subject_id;
    new.chapter_id := v_chapter_id;
  end if;

  if new.subject_id is null and new.chapter_id is null
    and new.result = 'wrong_question'
  then
    return new;
  end if;

  if not exists (
    select 1
    from jsonb_array_elements(coalesce(v_selected_chapters, '[]'::jsonb))
      as selected(chapter)
    where selected.chapter ->> 'subject_id' = new.subject_id
      and selected.chapter ->> 'chapter_id' = new.chapter_id
  ) then
    raise exception 'Attempt chapter must be selected for this session';
  end if;

  return new;
end;
$$;

drop trigger if exists attempts_validate_chapter on public.attempts;
create trigger attempts_validate_chapter
  before insert or update of session_id, user_id, subject_id, chapter_id, result
  on public.attempts
  for each row execute function public.validate_attempt_chapter();

create or replace function public.upsert_session_with_attempts(
  p_session jsonb,
  p_attempts jsonb,
  p_weak_topics jsonb
)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_session_id uuid := (p_session ->> 'id')::uuid;
  v_attempt_count integer;
  v_total_attempt_count integer;
  v_right_count integer;
  v_wrong_count integer;
  v_couldnt_solve_count integer;
  v_attempt_time_ms bigint;
  v_selected_chapters jsonb;
  affected_rows integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  v_selected_chapters := case
    when jsonb_typeof(p_session -> 'selected_chapters') = 'array' then
      case
        when jsonb_array_length(p_session -> 'selected_chapters') > 0
          then p_session -> 'selected_chapters'
        when p_session ->> 'subject_id' is not null
          and p_session ->> 'chapter_id' is not null
          then jsonb_build_array(jsonb_build_object(
            'subject_id', p_session ->> 'subject_id',
            'chapter_id', p_session ->> 'chapter_id'
          ))
        else '[]'::jsonb
      end
    when p_session ->> 'subject_id' is not null
      and p_session ->> 'chapter_id' is not null
      then jsonb_build_array(jsonb_build_object(
        'subject_id', p_session ->> 'subject_id',
        'chapter_id', p_session ->> 'chapter_id'
      ))
    else '[]'::jsonb
  end;

  insert into public.sessions (
    id, user_id, subject_id, subject_name, chapter_id, chapter_name,
    selected_chapters, syllabus_exam, started_at, ended_at,
    planned_duration_minutes, status, session_kind, right_count,
    wrong_count, couldnt_solve_count, timed_question_count, active_time_ms,
    avg_time_per_question_ms
  ) values (
    v_session_id, auth.uid(), p_session ->> 'subject_id',
    p_session ->> 'subject_name', p_session ->> 'chapter_id',
    p_session ->> 'chapter_name',
    v_selected_chapters,
    p_session ->> 'syllabus_exam',
    (p_session ->> 'started_at')::timestamptz,
    (p_session ->> 'ended_at')::timestamptz,
    (p_session ->> 'planned_duration_minutes')::integer,
    p_session ->> 'status',
    coalesce(p_session ->> 'session_kind', 'practice'),
    (p_session ->> 'right_count')::integer,
    (p_session ->> 'wrong_count')::integer,
    (p_session ->> 'couldnt_solve_count')::integer,
    (p_session ->> 'timed_question_count')::integer,
    (p_session ->> 'active_time_ms')::bigint,
    nullif(p_session ->> 'avg_time_per_question_ms', '')::bigint
  )
  on conflict (id) do update set
    subject_id = excluded.subject_id,
    subject_name = excluded.subject_name,
    chapter_id = excluded.chapter_id,
    chapter_name = excluded.chapter_name,
    selected_chapters = excluded.selected_chapters,
    syllabus_exam = excluded.syllabus_exam,
    started_at = excluded.started_at,
    ended_at = excluded.ended_at,
    planned_duration_minutes = excluded.planned_duration_minutes,
    status = excluded.status,
    session_kind = excluded.session_kind,
    right_count = excluded.right_count,
    wrong_count = excluded.wrong_count,
    couldnt_solve_count = excluded.couldnt_solve_count,
    timed_question_count = excluded.timed_question_count,
    active_time_ms = excluded.active_time_ms,
    avg_time_per_question_ms = excluded.avg_time_per_question_ms
  where public.sessions.user_id = (select auth.uid());

  get diagnostics affected_rows = row_count;
  if affected_rows = 0 then
    raise exception 'Session does not belong to the authenticated user';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(coalesce(p_attempts, '[]'::jsonb))
      as incoming(session_id uuid)
    where incoming.session_id is distinct from v_session_id
  ) then
    raise exception 'All attempts must belong to the supplied session';
  end if;

  select
    count(*) filter (where incoming.result <> 'wrong_question')::integer,
    count(*)::integer,
    count(*) filter (where incoming.result = 'right')::integer,
    count(*) filter (where incoming.result = 'wrong')::integer,
    count(*) filter (where incoming.result = 'couldnt_solve')::integer,
    coalesce(sum(incoming.time_ms) filter (where incoming.result <> 'wrong_question'), 0)
    into v_attempt_count, v_total_attempt_count, v_right_count, v_wrong_count,
      v_couldnt_solve_count, v_attempt_time_ms
  from jsonb_to_recordset(coalesce(p_attempts, '[]'::jsonb))
    as incoming(id uuid, result text, time_ms bigint);

  if v_attempt_count > 0 and (
    v_attempt_count <> (p_session ->> 'timed_question_count')::integer
    or v_right_count <> (p_session ->> 'right_count')::integer
    or v_wrong_count <> (p_session ->> 'wrong_count')::integer
    or v_couldnt_solve_count <>
      (p_session ->> 'couldnt_solve_count')::integer
    or v_attempt_time_ms <> (p_session ->> 'active_time_ms')::bigint
  ) then
    raise exception 'Session totals do not match its attempts';
  end if;

  insert into public.attempts (
    id, user_id, session_id, subject_id, chapter_id, question_id,
    time_ms, result, cause, slip_subtype, topic_ids, note, created_at, updated_at
  )
  select
    incoming.id, (select auth.uid()), incoming.session_id,
    incoming.subject_id, incoming.chapter_id, incoming.question_id,
    incoming.time_ms, incoming.result, incoming.cause,
    incoming.slip_subtype, coalesce(incoming.topic_ids, '{}'),
    incoming.note, coalesce(incoming.created_at, now()),
    coalesce(incoming.updated_at, now())
  from jsonb_to_recordset(coalesce(p_attempts, '[]'::jsonb))
    as incoming(
      id uuid,
      session_id uuid,
      subject_id text,
      chapter_id text,
      question_id uuid,
      time_ms bigint,
      result text,
      cause text,
      slip_subtype text,
      topic_ids text[],
      note text,
      created_at timestamptz,
      updated_at timestamptz
    )
  on conflict (id) do update set
    subject_id = excluded.subject_id,
    chapter_id = excluded.chapter_id,
    question_id = excluded.question_id,
    time_ms = excluded.time_ms,
    result = excluded.result,
    cause = excluded.cause,
    slip_subtype = excluded.slip_subtype,
    topic_ids = excluded.topic_ids,
    note = excluded.note,
    created_at = excluded.created_at,
    updated_at = excluded.updated_at
  where public.attempts.user_id = (select auth.uid())
    and public.attempts.session_id = excluded.session_id;

  get diagnostics affected_rows = row_count;
  if affected_rows <> v_total_attempt_count then
    raise exception 'One or more attempts could not be saved for this session';
  end if;

  delete from public.session_weak_topics
  where session_weak_topics.session_id = v_session_id;

  insert into public.session_weak_topics (
    session_id, subject_id, chapter_id, topic_id, topic_name, question_count
  )
  select
    v_session_id,
    coalesce(topics.subject_id, ''),
    coalesce(topics.chapter_id, ''),
    topics.topic_id,
    topics.topic_name,
    topics.question_count
  from jsonb_to_recordset(coalesce(p_weak_topics, '[]'::jsonb))
    as topics(
      subject_id text,
      chapter_id text,
      topic_id text,
      topic_name text,
      question_count integer
    );
end;
$$;

revoke all on function public.upsert_session_with_attempts(jsonb, jsonb, jsonb)
  from public, anon;
grant execute on function public.upsert_session_with_attempts(jsonb, jsonb, jsonb)
  to authenticated;
