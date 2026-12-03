-- Apply after setup.sql, including on an existing installation of the kit.
begin;
insert into public.pet_species(id, sort, label, icon, feed_line, trick)
values ('gosha', 8, 'гусь', '🪿', 'показывает крылом «ОК»', 'надевает очки и делает дэб'),
       ('duck', 9, 'утка', '🦆', 'подбрасывает горошину и ловит клювом', 'нарезает мясо тонкими ломтиками'),
       ('rooster', 10, 'петух', '🐓', 'ловит зерно на лету', 'клюёт игрушечный череп'),
       ('dog', 11, 'пёс', '🐕', 'встаёт во весь рост', 'толкает мяч')
on conflict (id) do nothing;

-- Keep the original rows in place while allowing one pet of each species per owner.
do $$
begin
  if exists (select 1 from pg_constraint where conrelid='public.player_pets'::regclass
             and conname='player_pets_pkey' and cardinality(conkey)=1) then
    alter table public.player_pets drop constraint player_pets_pkey, add primary key(owner,species);
  end if;
end $$;

create table if not exists public.pet_households (
  owner uuid primary key,
  active_species text not null,
  foreign key(owner,active_species) references public.player_pets(owner,species) on delete cascade
);
alter table public.pet_households enable row level security;
revoke all on public.pet_households from public,anon,authenticated;
-- Когда игрок впервые завёл питомца и когда последний раз открывал приложение.
alter table public.pet_households add column if not exists first_seen timestamptz not null default now();
alter table public.pet_households add column if not exists last_seen timestamptz not null default now();
insert into public.pet_households(owner,active_species)
  select distinct on (owner) owner,species from public.player_pets order by owner,species
  on conflict(owner) do nothing;

create or replace function public.pet_visit(p_action text default 'open',p_species text default null,p_name text default null,p_rev bigint default null,p_request uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  target text; u uuid:=auth.uid(); s public.player_pets%rowtype; e text; moment timestamptz:=now(); changed boolean:=false;
begin
  if u is null then raise exception 'login_required'; end if;
  if p_action is null or p_action not in ('open','adopt','feed','play','sleep','trick','switch','wake') then raise exception 'unknown_action'; end if;
  if p_action='adopt' then
    if p_name is null or length(btrim(p_name)) not between 1 and 32 then raise exception 'bad_name'; end if;
    if not exists(select 1 from public.pet_species where id=p_species) then raise exception 'bad_species'; end if;
    insert into public.player_pets(owner,species,name) values(u,p_species,btrim(p_name)) on conflict(owner,species) do nothing;
  end if;
  if p_action in ('adopt','switch') then
    if not exists(select 1 from public.player_pets where owner=u and species=p_species) then
      raise exception 'choose_first';
    end if;
    insert into public.pet_households(owner,active_species) values(u,p_species)
      on conflict(owner) do update set active_species=excluded.active_species;
  end if;
  target:=coalesce(p_species,(select active_species from public.pet_households where owner=u));
  select * into s from public.player_pets where owner=u and species=target for update;
  if not found then if p_action='open' then return null; end if; raise exception 'choose_first'; end if;
  if s.sleep_until<=moment then
    -- Даже после долгого отсутствия сон даёт награду только один раз.
    s.events:=jsonb_build_array(jsonb_build_object('type','wake','at',s.sleep_until))||s.events;
    s.energy:=least(100,s.energy+40); s.sleep_until:=null; s.rev:=s.rev+1; changed:=true;
    if s.journey=2 then s.journey:=3; end if;
  end if;
  if p_action not in ('open','adopt','switch') and (p_action<>'wake' or s.sleep_until is not null) and (p_request is null or p_request is distinct from s.last_request) then
    if p_request is null then raise exception 'request_required'; end if;
    if p_rev is distinct from s.rev then raise exception 'stale'; end if;
    if s.sleep_until is not null and p_action<>'wake' then raise exception 'asleep'; end if;
    case p_action
      when 'wake' then
        s.energy:=least(100,s.energy+greatest(0,least(40,floor(40-4*extract(epoch from s.sleep_until-moment))::int)));
        s.sleep_until:=null; e:='wake';
      when 'feed' then
        if s.food=100 then raise exception 'full'; end if;
        s.food:=least(100,s.food+30); if s.journey=0 then s.journey:=1; end if; e:='feed';
      when 'play' then
        if s.energy<15 then raise exception 'tired'; end if;
        s.food:=greatest(0,s.food-10); s.energy:=s.energy-15; s.joy:=least(100,s.joy+25); s.games:=s.games+1;
        if s.journey=1 then s.journey:=2; end if; e:='play';
      when 'sleep' then
        if s.energy=100 then raise exception 'rested'; end if; s.sleep_until:=moment+interval '10 seconds';
      when 'trick' then
        if s.games<3 then raise exception 'locked'; end if; e:='trick';
    end case;
    if e is not null then s.events:=jsonb_build_array(jsonb_build_object('type',e,'at',moment))||s.events; end if;
    s.rev:=s.rev+1; s.last_request:=p_request; changed:=true;
  end if;
  if changed then
    while jsonb_array_length(s.events)>10 loop s.events:=s.events-10; end loop;
    update public.player_pets set food=s.food,joy=s.joy,energy=s.energy,games=s.games,journey=s.journey,sleep_until=s.sleep_until,events=s.events,rev=s.rev,last_request=s.last_request where owner=u and species=target;
  end if;
  update public.pet_households set last_seen=moment where owner=u;
  return (to_jsonb(s)-'owner'-'last_request') || jsonb_build_object('roster',
    (select jsonb_object_agg(species,name) from public.player_pets where owner=u));
end $$;
revoke all on function public.pet_visit(text,text,text,bigint,uuid) from public,anon,authenticated;
grant execute on function public.pet_visit(text,text,text,bigint,uuid) to authenticated;
-- Compatibility for earlier clients. Current clients target the bird explicitly.
create or replace function public.pet_wake(p_rev bigint,p_request uuid)
returns jsonb language sql security definer set search_path='' as $$
  select public.pet_visit('wake',null,null,p_rev,p_request);
$$;
revoke all on function public.pet_wake(bigint,uuid) from public,anon,authenticated;
grant execute on function public.pet_wake(bigint,uuid) to authenticated;
commit;
