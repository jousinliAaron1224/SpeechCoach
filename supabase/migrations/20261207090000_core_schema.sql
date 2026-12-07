-- Ticket 02: profiles, sessions, messages, RLS and the private TTS audio cache bucket.
-- Sessions, messages and cached audio are written by the voice gateway (secret key, bypasses RLS);
-- signed-in users, including anonymous ones, can only read their own rows.

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  chinese_rescue_default boolean not null default true,
  tts_speed numeric(2, 1) not null default 1.0 check (tts_speed in (0.8, 1.0, 1.2)),
  voice_preference text,
  -- Commercial placeholders: recorded accurately, not enforced as a paywall in the MVP.
  free_sessions_remaining integer not null default 1 check (free_sessions_remaining >= 0),
  signup_bonus_granted boolean not null default false,
  subscription_status text not null default 'free',
  locked_price_tier text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles: read own" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

create policy "profiles: update own" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Users may change their preferences only; quota and subscription columns stay server-controlled.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (chinese_rescue_default, tts_speed, voice_preference) on public.profiles to authenticated;

create function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function public.touch_updated_at();

-- Anonymous trial starts with 1 free session; a registered account gets +2, exactly once,
-- whether the user registers directly or upgrades an anonymous account (same user id, so
-- sessions and messages carry over).
create function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, free_sessions_remaining, signup_bonus_granted)
  values (
    new.id,
    case when new.is_anonymous then 1 else 3 end,
    not new.is_anonymous
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create function public.handle_auth_user_upgraded()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
  set free_sessions_remaining = free_sessions_remaining + 2,
      signup_bonus_granted = true
  where id = new.id and signup_bonus_granted = false;
  return new;
end;
$$;

create trigger on_auth_user_upgraded
  after update of is_anonymous on auth.users
  for each row
  when (old.is_anonymous is true and new.is_anonymous is false)
  execute function public.handle_auth_user_upgraded();

revoke execute on function public.handle_new_auth_user() from public, anon, authenticated;
revoke execute on function public.handle_auth_user_upgraded() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- sessions
-- ---------------------------------------------------------------------------
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  scenario_id uuid, -- references public.scenarios once Ticket 06 adds it
  chinese_rescue_enabled boolean not null default false,
  status text not null default 'active' check (status in ('active', 'completed')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  -- Cost telemetry, updated by the gateway after every turn and at session end.
  duration_seconds integer not null default 0,
  turn_count integer not null default 0,
  estimated_tts_chars integer not null default 0
);

create index sessions_user_started_idx on public.sessions (user_id, started_at desc);

alter table public.sessions enable row level security;

create policy "sessions: read own" on public.sessions
  for select to authenticated
  using ((select auth.uid()) = user_id);

revoke all on public.sessions from anon, authenticated;
grant select on public.sessions to authenticated;

-- ---------------------------------------------------------------------------
-- messages
-- ---------------------------------------------------------------------------
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  turn_id text not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  is_rescue_turn boolean not null default false,
  audio_path text, -- object path in the tts-audio bucket
  audio_sample_rate_hz integer,
  assist_cache jsonb, -- translation / dual-register rewrites (Ticket 04)
  created_at timestamptz not null default now(),
  unique (session_id, turn_id, role)
);

create index messages_session_created_idx on public.messages (session_id, created_at);
create index messages_user_idx on public.messages (user_id);

alter table public.messages enable row level security;

create policy "messages: read own" on public.messages
  for select to authenticated
  using ((select auth.uid()) = user_id);

revoke all on public.messages from anon, authenticated;
grant select on public.messages to authenticated;

-- ---------------------------------------------------------------------------
-- TTS audio cache: private bucket, objects stored as <user_id>/<session_id>/<file>
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('tts-audio', 'tts-audio', false)
on conflict (id) do nothing;

create policy "tts-audio: read own" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'tts-audio'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ---------------------------------------------------------------------------
-- Gateway-only helper: open a practice session and record the free-session usage atomically.
-- The quota is recorded, never enforced (no paywall in the MVP), so it floors at 0.
-- ---------------------------------------------------------------------------
create function public.start_practice_session(
  p_user_id uuid,
  p_chinese_rescue_enabled boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session_id uuid;
begin
  insert into public.sessions (user_id, chinese_rescue_enabled)
  values (p_user_id, p_chinese_rescue_enabled)
  returning id into v_session_id;

  update public.profiles
  set free_sessions_remaining = greatest(free_sessions_remaining - 1, 0)
  where id = p_user_id;

  return v_session_id;
end;
$$;

revoke execute on function public.start_practice_session(uuid, boolean) from public, anon, authenticated;
grant execute on function public.start_practice_session(uuid, boolean) to service_role;
