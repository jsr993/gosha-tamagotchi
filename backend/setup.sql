-- Для нового учебного проекта Supabase. Одной транзакцией, выполнить один раз.
begin;
create table public.pet_species (
  id text primary key, sort integer not null unique, label text not null,
  icon text not null, feed_line text not null, trick text not null
);
insert into public.pet_species values
 ('cs2-chicken',1,'курочка из cs2','🐔','склёвывает последнее зерно и замирает','бежит за следами ботинка'),
 ('bulbasaur',2,'бульбазавр','🌱','ест ягоду и покачивает луковицей','протягивает ягоду лозой'),
 ('pikachu',3,'пикачу','⚡','грызёт яблоко, придерживая его лапами','зажигает щёки'),
 ('hermit-crab',4,'рак-отшельник','🐚','выглядывает из раковины за крошкой','стучит клешнёй в свой дом'),
 ('cassette-robot',5,'кассетный робот','📼','втягивает батарейку и щёлкает крышкой','отбивает ритм катушками'),
 ('desktop-ghost',6,'привидение рабочего стола','👻','откусывает угол у нарисованного файла','проходит сквозь рамку окна'),
 ('word-clip',7,'скрепка из word 2000-х','📎','подтягивает к себе угол листа','складывается в звезду');
create table public.player_pets (
  owner uuid primary key references auth.users(id) on delete cascade,
  species text not null references public.pet_species(id), name text not null check (length(name) between 1 and 32),
  food int not null default 30 check(food between 0 and 100), joy int not null default 70 check(joy between 0 and 100), energy int not null default 60 check(energy between 0 and 100),
  games int not null default 0, journey int not null default 0, sleep_until timestamptz,
  events jsonb not null default '[]', rev bigint not null default 1, last_request uuid
);
alter table public.pet_species enable row level security;
alter table public.player_pets enable row level security;
revoke all on public.pet_species,public.player_pets from public,anon,authenticated;
grant select on public.pet_species,public.player_pets to authenticated;
create policy read_catalog on public.pet_species for select to authenticated using(true);
create policy own_pet on public.player_pets for select to authenticated using(owner=(select auth.uid()));

-- Единственная точка записи. Клиент передаёт намерение, но не owner или шкалы.
create function public.pet_visit(p_action text default 'open',p_species text default null,p_name text default null,p_rev bigint default null,p_request uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  u uuid:=auth.uid(); s public.player_pets%rowtype; e text; moment timestamptz:=now(); changed boolean:=false;
begin
  if u is null then raise exception 'login_required'; end if;
  if p_action is null or p_action not in ('open','adopt','feed','play','sleep','trick') then raise exception 'unknown_action'; end if;
  if p_action='adopt' then
    if p_name is null or length(btrim(p_name)) not between 1 and 32 then raise exception 'bad_name'; end if;
    if not exists(select 1 from public.pet_species where id=p_species) then raise exception 'bad_species'; end if;
    insert into public.player_pets(owner,species,name) values(u,p_species,btrim(p_name)) on conflict(owner) do nothing;
  end if;
  select * into s from public.player_pets where owner=u for update;
  if not found then if p_action='open' then return null; end if; raise exception 'choose_first'; end if;
  if s.sleep_until<=moment then
    -- Даже после долгого отсутствия сон даёт награду только один раз.
    s.events:=jsonb_build_array(jsonb_build_object('type','wake','at',s.sleep_until))||s.events;
    s.energy:=least(100,s.energy+40); s.sleep_until:=null; s.rev:=s.rev+1; changed:=true;
    if s.journey=2 then s.journey:=3; end if;
  end if;
  if p_action not in ('open','adopt') and (p_request is null or p_request is distinct from s.last_request) then
    if p_request is null then raise exception 'request_required'; end if;
    if p_rev is distinct from s.rev then raise exception 'stale'; end if;
    if s.sleep_until is not null then raise exception 'asleep'; end if;
    case p_action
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
    update public.player_pets set food=s.food,joy=s.joy,energy=s.energy,games=s.games,journey=s.journey,sleep_until=s.sleep_until,events=s.events,rev=s.rev,last_request=s.last_request where owner=u;
  end if;
  return to_jsonb(s)-'owner'-'last_request';
end $$;
revoke all on function public.pet_visit(text,text,text,bigint,uuid) from public,anon,authenticated;
grant execute on function public.pet_visit(text,text,text,bigint,uuid) to authenticated;
commit;
