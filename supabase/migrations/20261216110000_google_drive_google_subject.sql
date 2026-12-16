-- Store Google's stable account subject alongside its display email.
-- Email addresses can change; the subject is the account identity used when
-- deciding whether an OAuth callback may reuse an existing refresh token.
alter table public.google_drive_connections
  add column if not exists google_subject text;

create index if not exists google_drive_connections_google_subject_idx
  on public.google_drive_connections (google_subject)
  where google_subject is not null;
