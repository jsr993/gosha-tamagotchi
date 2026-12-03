-- Только для облачного Supabase, после admin.sql. Нужна функции telegram-auth (вход внутри Mini App).
begin;
-- Ищет аккаунт игрока по Telegram id. При первом входе из Mini App привязывает прежний аккаунт,
-- созданный через веб-вход Telegram, если у него тот же ник и он ещё ни к кому не привязан.
create or replace function public.telegram_user_lookup(p_telegram_id text, p_username text default null)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select id from auth.users where raw_app_meta_data->>'telegram_id' = p_telegram_id
      order by created_at limit 1),
    (select min(u.id::text)::uuid from auth.users u
      where p_username is not null
        and lower(u.raw_user_meta_data->>'preferred_username') = lower(p_username)
        and u.raw_app_meta_data->>'telegram_id' is null
        and u.raw_app_meta_data->>'provider' = 'custom:telegram'
      having count(*) = 1)
  );
$$;
revoke all on function public.telegram_user_lookup(text, text) from public, anon, authenticated;
grant execute on function public.telegram_user_lookup(text, text) to service_role;

drop view if exists admin.players;
create view admin.players with (security_invoker = true) as
select
  u.id as user_id,
  coalesce(u.raw_user_meta_data->>'preferred_username', u.raw_user_meta_data->>'user_name') as telegram_username,
  coalesce(u.raw_user_meta_data->>'name', u.raw_user_meta_data->>'full_name') as telegram_name,
  coalesce(u.raw_app_meta_data->>'telegram_id', u.raw_user_meta_data->>'id') as telegram_id,
  case when u.raw_app_meta_data->>'telegram_id' is not null then 'mini app' else 'сайт' end as signed_in_via,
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
revoke all on all tables in schema admin from public, anon, authenticated;
commit;
