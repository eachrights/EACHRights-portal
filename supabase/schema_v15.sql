-- Step: Google Calendar sync. Run in the SQL Editor after schema_v14.sql.
-- Stores each person's Google refresh token. The token is a secret: staff and the browser can never read this
-- table. Only the two Edge Functions (google-sync, google-oauth-callback) read it, using the service role key.
create table if not exists google_connections (
  user_id uuid primary key references profiles(id) on delete cascade,
  google_email text,
  refresh_token text not null,
  connected_at timestamptz not null default now(),
  last_synced_at timestamptz
);
alter table google_connections enable row level security;   -- no policies: nothing but the service role gets in
revoke all on google_connections from anon, authenticated;

-- What the browser may ask: am I connected, and as whom. Never returns the token.
create or replace function google_status() returns jsonb
language sql security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('connected', true, 'email', google_email, 'last_synced_at', last_synced_at)
       from google_connections where user_id = auth.uid()),
    jsonb_build_object('connected', false));
$$;
revoke all on function google_status() from public, anon;
grant execute on function google_status() to authenticated;
