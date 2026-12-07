-- New Supabase projects no longer grant table privileges to API roles by default.
-- The voice gateway (secret key = service_role) writes sessions, messages and telemetry.
grant select, insert, update, delete on public.profiles to service_role;
grant select, insert, update, delete on public.sessions to service_role;
grant select, insert, update, delete on public.messages to service_role;
