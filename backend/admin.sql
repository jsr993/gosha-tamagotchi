-- Только для облачного Supabase, после setup.sql и gosha.sql.
-- Схема admin не открыта в Data API: смотреть в Table Editor (схема admin) или через SQL Editor.
begin;
create schema if not exists admin;
revoke all on schema admin from public, anon, authenticated;

-- Один ряд на каждого вошедшего человека, даже если он ещё никого не завёл.
create or replace view admin.players with (security_invoker = true) as
select
  u.id as user_id,
  coalesce(u.raw_user_meta_data->>'preferred_username', u.raw_user_meta_data->>'user_name') as telegram_username,
  coalesce(u.raw_user_meta_data->>'name', u.raw_user_meta_data->>'full_name') as telegram_name,
  coalesce(u.raw_user_meta_data->>'provider_id', u.raw_user_meta_data->>'sub') as telegram_id,
  u.created_at as registered_at,
  u.last_sign_in_at,
  h.last_seen as last_visit_at,
  h.active_species,
  count(p.species) as pets_count,
  coalesce(sum(p.games), 0) as games_total,
  jsonb_object_agg(p.species, p.name) filter (where p.species is not null) as pets
from auth.users u
left join public.pet_households h on h.owner = u.id
left join public.player_pets p on p.owner = u.id
group by u.id, h.last_seen, h.active_species;

-- Один ряд на каждого питомца с его текущими шкалами.
create or replace view admin.pets with (security_invoker = true) as
select
  p.owner as user_id,
  coalesce(u.raw_user_meta_data->>'preferred_username', u.raw_user_meta_data->>'user_name') as telegram_username,
  p.species, p.name, p.food, p.joy, p.energy, p.games, p.sleep_until,
  jsonb_array_length(p.events) as recent_events
from public.player_pets p
join auth.users u on u.id = p.owner;

revoke all on all tables in schema admin from public, anon, authenticated;
commit;
