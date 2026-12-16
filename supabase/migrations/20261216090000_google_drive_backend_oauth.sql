-- Backend-only Google Drive OAuth credentials.
-- The Worker uses the service-role key; browser roles have no table privileges.

create table if not exists public.google_drive_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  google_email text,
  token_ciphertext text not null,
  token_iv text not null,
  status text not null default 'connected'
    check (status in ('connected', 'reauthorization_required')),
  scopes text[] not null default '{}',
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.google_drive_oauth_states (
  state_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  return_to text not null,
  code_verifier text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists google_drive_oauth_states_expires_at_idx
  on public.google_drive_oauth_states (expires_at);

alter table public.google_drive_connections enable row level security;
alter table public.google_drive_oauth_states enable row level security;

revoke all on public.google_drive_connections from public, anon, authenticated;
revoke all on public.google_drive_oauth_states from public, anon, authenticated;
grant all on public.google_drive_connections to service_role;
grant all on public.google_drive_oauth_states to service_role;

comment on table public.google_drive_connections is
  'Encrypted Google Drive refresh tokens. Access is restricted to the trusted Cloudflare Worker service role.';
comment on table public.google_drive_oauth_states is
  'Single-use, short-lived OAuth state records; no browser role access.';

-- Atomically consume OAuth state so concurrent/replayed callbacks cannot reuse it.
create or replace function public.consume_google_drive_oauth_state(p_state_hash text)
returns table (user_id uuid, return_to text, code_verifier text, expires_at timestamptz)
language sql
security definer
set search_path = public
as $$
  delete from public.google_drive_oauth_states as state
  where state.state_hash = p_state_hash
  returning state.user_id, state.return_to, state.code_verifier, state.expires_at;
$$;

revoke all on function public.consume_google_drive_oauth_state(text) from public, anon, authenticated;
grant execute on function public.consume_google_drive_oauth_state(text) to service_role;
