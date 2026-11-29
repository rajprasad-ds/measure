-- Per-account per-chapter attempt threshold for syllabus coverage.
-- A chapter counts as "touched" when right + wrong attempts across all
-- saved sessions reach this threshold. Default 90, editable on the
-- session summary page.

create table if not exists public.chapter_thresholds (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  chapter_id text not null,
  threshold integer not null default 90,
  updated_at timestamptz not null default now(),
  constraint chapter_thresholds_one_per_user_chapter
    unique (user_id, chapter_id),
  constraint chapter_thresholds_positive
    check (threshold > 0)
);

alter table public.chapter_thresholds enable row level security;

drop policy if exists "Chapter thresholds select own"
  on public.chapter_thresholds;
create policy "Chapter thresholds select own"
  on public.chapter_thresholds
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Chapter thresholds insert own"
  on public.chapter_thresholds;
create policy "Chapter thresholds insert own"
  on public.chapter_thresholds
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Chapter thresholds update own"
  on public.chapter_thresholds;
create policy "Chapter thresholds update own"
  on public.chapter_thresholds
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Chapter thresholds delete own"
  on public.chapter_thresholds;
create policy "Chapter thresholds delete own"
  on public.chapter_thresholds
  for delete to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete
  on public.chapter_thresholds to authenticated;

create index if not exists chapter_thresholds_user_id_idx
  on public.chapter_thresholds (user_id);

create index if not exists chapter_thresholds_updated_idx
  on public.chapter_thresholds (updated_at desc);