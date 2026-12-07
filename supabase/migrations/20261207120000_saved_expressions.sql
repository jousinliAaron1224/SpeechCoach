-- Ticket 04: bubble assist cache on messages, and the user's saved expressions ("我的收藏").
-- Like sessions and messages, both are written only by the voice gateway (secret key);
-- signed-in users, including anonymous ones, read their own rows.

-- ---------------------------------------------------------------------------
-- messages.assist_cache: bubble help already worked out, so a second tap is free.
--
-- Shape (keys are added by merging, never by replacing the whole value):
--   assistant row of a turn: { "translation": "<繁體中文翻譯>" }
--   user row of a turn:      { "rewrite": [
--                                { "register": "formal", "english": "...", "chineseNote": "..." },
--                                { "register": "casual", "english": "...", "chineseNote": "..." }
--                              ] }
-- "rewrite" always holds exactly one formal and one casual entry, in that order.
-- ---------------------------------------------------------------------------
create function public.merge_message_assist_cache(
  p_session_id uuid,
  p_turn_id text,
  p_role text,
  p_patch jsonb
)
returns void
language sql
set search_path = ''
as $$
  update public.messages
  set assist_cache =
    case when jsonb_typeof(assist_cache) = 'object' then assist_cache else '{}'::jsonb end
    || p_patch
  where session_id = p_session_id
    and turn_id = p_turn_id
    and role = p_role
    and jsonb_typeof(p_patch) = 'object';
$$;

revoke execute on function public.merge_message_assist_cache(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.merge_message_assist_cache(uuid, text, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- saved_expressions
-- ---------------------------------------------------------------------------
create table public.saved_expressions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- One spoken sentence; the gateway applies the same length limits before saving.
  english text not null check (char_length(english) between 1 and 300),
  chinese_note text not null default '' check (char_length(chinese_note) <= 300),
  register text check (register in ('formal', 'casual')),
  -- Where the expression came from, when it came from a conversation bubble.
  source_session_id uuid references public.sessions (id) on delete set null,
  source_turn_id text,
  audio_path text, -- object path in the tts-audio bucket: <user_id>/saved/<id>.wav
  audio_sample_rate_hz integer,
  created_at timestamptz not null default now(),
  -- A user keeps each sentence once; saving it again returns the existing row.
  unique (user_id, english)
);

create index saved_expressions_user_created_idx
  on public.saved_expressions (user_id, created_at desc);
create index saved_expressions_source_session_idx
  on public.saved_expressions (source_session_id)
  where source_session_id is not null;

alter table public.saved_expressions enable row level security;

-- Ownership is the only condition, on purpose: what a user has saved stays readable
-- (and replayable) forever, whatever their subscription state.
create policy "saved_expressions: read own" on public.saved_expressions
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "saved_expressions: delete own" on public.saved_expressions
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Users may look at and remove their own expressions; saving goes through the gateway,
-- which also caches the audio.
revoke all on public.saved_expressions from anon, authenticated;
grant select, delete on public.saved_expressions to authenticated;
grant select, insert, update, delete on public.saved_expressions to service_role;

-- ---------------------------------------------------------------------------
-- Saved expression audio: tts-audio bucket, objects stored as <user_id>/saved/<expression_id>.wav
-- Reading is already covered by "tts-audio: read own" (first folder = user id).
-- Removing a saved expression may also remove its audio; conversation audio under
-- <user_id>/<session_id>/ stays gateway-managed.
-- ---------------------------------------------------------------------------
create policy "tts-audio: delete own saved" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'tts-audio'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (storage.foldername(name))[2] = 'saved'
  );
