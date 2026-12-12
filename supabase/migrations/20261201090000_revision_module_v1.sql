alter table public.sessions
  drop constraint if exists sessions_session_kind_check;

alter table public.sessions
  add constraint sessions_session_kind_check
  check (session_kind in ('practice', 'question_revision', 'fact_revision'));

alter table public.sessions
  add column if not exists activity_segments jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'sessions_activity_segments_array_check'
      and conrelid = 'public.sessions'::regclass
  ) then
    alter table public.sessions
      add constraint sessions_activity_segments_array_check
      check (jsonb_typeof(activity_segments) = 'array');
  end if;
end;
$$;

alter table public.questions
  add column if not exists revision_interval_days numeric(12, 4)
    check (revision_interval_days is null or revision_interval_days > 0),
  add column if not exists revision_last_reviewed_at timestamptz;

alter table public.fact_cards
  add column if not exists revision_interval_days numeric(12, 4)
    check (revision_interval_days is null or revision_interval_days > 0);

update public.fact_cards
set revision_interval_days = extract(epoch from (due_at - last_reviewed_at)) / 86400
where revision_interval_days is null
  and last_reviewed_at is not null
  and due_at > last_reviewed_at;

update public.fact_cards
set revision_interval_days = 2
where revision_interval_days is null;

create table if not exists public.question_reviews (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  question_id uuid not null references public.questions (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  reviewed_at timestamptz not null default now(),
  result text not null check (
    result in ('right', 'right_slow', 'wrong', 'couldnt_solve')
  ),
  time_ms bigint check (time_ms is null or time_ms >= 0),
  forgotten_fact_ids uuid[] not null default '{}',
  updated_at timestamptz not null default now(),
  constraint question_reviews_forgotten_fact_result_check check (
    result in ('wrong', 'couldnt_solve')
    or cardinality(forgotten_fact_ids) = 0
  )
);

create index if not exists question_reviews_user_question_reviewed_idx
  on public.question_reviews (user_id, question_id, reviewed_at desc);
create index if not exists question_reviews_user_session_idx
  on public.question_reviews (user_id, session_id);
create index if not exists question_reviews_user_updated_idx
  on public.question_reviews (user_id, updated_at);

alter table public.fact_reviews
  add column if not exists rating text
    check (rating is null or rating in ('again', 'hard', 'good', 'easy')),
  add column if not exists interval_days_before numeric(12, 4)
    check (interval_days_before is null or interval_days_before > 0),
  add column if not exists interval_days_after numeric(12, 4)
    check (interval_days_after is null or interval_days_after > 0),
  add column if not exists session_id uuid
    references public.sessions (id) on delete set null,
  add column if not exists question_review_id uuid
    references public.question_reviews (id) on delete set null;

create index if not exists fact_reviews_user_fact_reviewed_idx
  on public.fact_reviews (user_id, fact_id, reviewed_at desc);
create index if not exists fact_reviews_user_session_idx
  on public.fact_reviews (user_id, session_id);
create index if not exists fact_reviews_question_review_idx
  on public.fact_reviews (question_review_id)
  where question_review_id is not null;

alter table public.question_reviews enable row level security;

drop policy if exists "Users can read their own question reviews"
  on public.question_reviews;
create policy "Users can read their own question reviews"
  on public.question_reviews for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own question reviews"
  on public.question_reviews;
create policy "Users can insert their own question reviews"
  on public.question_reviews for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.questions
      where questions.id = question_reviews.question_id
        and questions.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.sessions
      where sessions.id = question_reviews.session_id
        and sessions.user_id = (select auth.uid())
        and sessions.session_kind = 'question_revision'
    )
    and not exists (
      select 1
      from unnest(question_reviews.forgotten_fact_ids) as forgotten(fact_id)
      left join public.fact_cards
        on fact_cards.id = forgotten.fact_id
        and fact_cards.user_id = (select auth.uid())
      left join public.question_fact_links
        on question_fact_links.question_id = question_reviews.question_id
        and question_fact_links.fact_id = forgotten.fact_id
        and question_fact_links.user_id = (select auth.uid())
        and question_fact_links.deleted_at is null
      where fact_cards.id is null or question_fact_links.question_id is null
    )
  );

drop policy if exists "Users can update their own question reviews"
  on public.question_reviews;
create policy "Users can update their own question reviews"
  on public.question_reviews for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.questions
      where questions.id = question_reviews.question_id
        and questions.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.sessions
      where sessions.id = question_reviews.session_id
        and sessions.user_id = (select auth.uid())
        and sessions.session_kind = 'question_revision'
    )
    and not exists (
      select 1
      from unnest(question_reviews.forgotten_fact_ids) as forgotten(fact_id)
      left join public.fact_cards
        on fact_cards.id = forgotten.fact_id
        and fact_cards.user_id = (select auth.uid())
      left join public.question_fact_links
        on question_fact_links.question_id = question_reviews.question_id
        and question_fact_links.fact_id = forgotten.fact_id
        and question_fact_links.user_id = (select auth.uid())
        and question_fact_links.deleted_at is null
      where fact_cards.id is null or question_fact_links.question_id is null
    )
  );

drop policy if exists "Users can delete their own question reviews"
  on public.question_reviews;
create policy "Users can delete their own question reviews"
  on public.question_reviews for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own fact reviews"
  on public.fact_reviews;
create policy "Users can insert their own fact reviews"
  on public.fact_reviews for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.fact_cards
      where fact_cards.id = fact_reviews.fact_id
        and fact_cards.user_id = (select auth.uid())
    )
    and (
      fact_reviews.session_id is null
      or exists (
        select 1 from public.sessions
        where sessions.id = fact_reviews.session_id
          and sessions.user_id = (select auth.uid())
          and sessions.session_kind in ('question_revision', 'fact_revision')
      )
    )
    and (
      fact_reviews.question_review_id is null
      or exists (
        select 1 from public.question_reviews
        where question_reviews.id = fact_reviews.question_review_id
          and question_reviews.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "Users can update their own fact reviews"
  on public.fact_reviews;
create policy "Users can update their own fact reviews"
  on public.fact_reviews for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.fact_cards
      where fact_cards.id = fact_reviews.fact_id
        and fact_cards.user_id = (select auth.uid())
    )
    and (
      fact_reviews.session_id is null
      or exists (
        select 1 from public.sessions
        where sessions.id = fact_reviews.session_id
          and sessions.user_id = (select auth.uid())
          and sessions.session_kind in ('question_revision', 'fact_revision')
      )
    )
    and (
      fact_reviews.question_review_id is null
      or exists (
        select 1 from public.question_reviews
        where question_reviews.id = fact_reviews.question_review_id
          and question_reviews.user_id = (select auth.uid())
      )
    )
  );

grant select, insert, update, delete on public.question_reviews to authenticated;

create trigger question_reviews_set_updated_at
  before update on public.question_reviews
  for each row execute function public.set_card_updated_at();
