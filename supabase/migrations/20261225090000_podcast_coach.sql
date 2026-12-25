-- Ticket 16: the podcast coach, and the debrief at the end of a coached conversation.

alter table public.scenarios
  drop constraint scenarios_persona_id_check,
  add constraint scenarios_persona_id_check check (
    persona_id in ('colleague', 'ielts_coach', 'podcast_coach', 'manager', 'overseas_client', 'interviewer', 'daily_life', 'custom')
  );

-- debrief_json: { "strength", "upgrades": [{ "original", "upgraded", "chineseNote", "register" }] }
alter table public.sessions
  drop constraint sessions_persona_id_check,
  add constraint sessions_persona_id_check check (
    persona_id in ('colleague', 'ielts_coach', 'podcast_coach', 'manager', 'overseas_client', 'interviewer', 'daily_life', 'custom')
  ),
  add column debrief_json jsonb check (debrief_json is null or jsonb_typeof(debrief_json) = 'object');

grant select, insert, update, delete on public.sessions to service_role;

insert into public.scenarios (persona_id, scenario_key, title, mode, participants)
values (
  'podcast_coach',
  'material_discussion',
  'Podcast 討論教練',
  'solo',
  '[{"name":"Alex","role":"One-on-one English speaking coach","gender":"male","personality_traits":["calm","attentive","curious","plain-spoken"],"speaking_style":"Plain, clear, natural spoken English. Short sentences and everyday words.","voice_ids":{"us":"Oliver","uk":"Duncan"}}]'::jsonb
);
