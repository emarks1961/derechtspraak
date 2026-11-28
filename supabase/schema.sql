-- R&V Bewind: schema voor Supabase (Postgres).
-- Uitvoeren in de Supabase SQL-editor (of via `supabase db push`). Opnieuw uitvoeren is veilig.
--
-- Wat hier staat: instellingen en indelingen per dossier (een persoon onder bewind),
-- wie toegang heeft, en per jaar de handmatige correcties. Bankafschriften en
-- transacties worden NIET opgeslagen; die blijven in de browser.

-- ---------------------------------------------------------------- tabellen

create table if not exists public.dossiers (
  id          uuid primary key default gen_random_uuid(),
  naam        text not null check (length(btrim(naam)) between 1 and 120),
  profiel     jsonb not null default '{}'::jsonb,   -- zaakgegevens en vaste antwoorden
  regels      jsonb not null default '[]'::jsonb,   -- indeling tegenpartij -> categorie
  rekeningen  jsonb not null default '{}'::jsonb,   -- IBAN -> omschrijving
  versie      integer not null default 1,           -- voorkomt dat twee gebruikers elkaar overschrijven
  created_by  uuid not null default auth.uid() references auth.users (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id)
);

create table if not exists public.dossier_leden (
  dossier_id  uuid not null references public.dossiers (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  rol         text not null check (rol in ('eigenaar', 'bewerker', 'lezer')),
  created_at  timestamptz not null default now(),
  primary key (dossier_id, user_id)
);
create index if not exists dossier_leden_user_idx on public.dossier_leden (user_id);

create table if not exists public.uitnodigingen (
  dossier_id  uuid not null references public.dossiers (id) on delete cascade,
  email       text not null check (email = lower(btrim(email))),
  rol         text not null check (rol in ('eigenaar', 'bewerker', 'lezer')),
  uitgenodigd_door uuid default auth.uid() references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (dossier_id, email)
);

create table if not exists public.rapportages (
  dossier_id  uuid not null references public.dossiers (id) on delete cascade,
  jaar        integer not null check (jaar between 2000 and 2100),
  overrides   jsonb not null default '{}'::jsonb,   -- keuze per transactie (id = rekening#volgnummer)
  handmatig   jsonb not null default '{}'::jsonb,   -- handmatige begin- en eindsaldi
  specificaties jsonb not null default '{}'::jsonb, -- per categorie boven EUR 2.000: toelichting en lijst van bonnen/facturen
  versie      integer not null default 1,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id),
  primary key (dossier_id, jaar)
);

-- Voor installaties van voor de specificatieplicht:
alter table public.rapportages add column if not exists specificaties jsonb not null default '{}'::jsonb;

-- ------------------------------------------------------- hulpfuncties

-- Heeft de ingelogde gebruiker minstens deze rol in het dossier?
-- lezer < bewerker < eigenaar. SECURITY DEFINER zodat de RLS-policies van
-- dossier_leden zichzelf niet aanroepen.
create or replace function public.heeft_rol(d uuid, minimaal text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.dossier_leden l
    where l.dossier_id = d
      and l.user_id = (select auth.uid())
      and case minimaal
            when 'lezer'    then l.rol in ('lezer', 'bewerker', 'eigenaar')
            when 'bewerker' then l.rol in ('bewerker', 'eigenaar')
            when 'eigenaar' then l.rol = 'eigenaar'
            else false
          end
  );
$$;
revoke all on function public.heeft_rol(uuid, text) from public, anon;
grant execute on function public.heeft_rol(uuid, text) to authenticated;

-- Versieteller en tijdstempel bij elke wijziging. Een update met een verouderde
-- versie wordt geweigerd (clientcode stuurt de versie mee die hij kent).
create or replace function public.bump_versie()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.versie := old.versie + 1;
    new.updated_at := now();
    new.updated_by := (select auth.uid());
    if tg_table_name = 'dossiers' then
      new.created_by := old.created_by;    -- kan niet worden aangepast
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists dossiers_bump on public.dossiers;
create trigger dossiers_bump before update on public.dossiers
  for each row execute function public.bump_versie();
drop trigger if exists rapportages_bump on public.rapportages;
create trigger rapportages_bump before update on public.rapportages
  for each row execute function public.bump_versie();

-- Wie een dossier aanmaakt wordt automatisch eigenaar.
create or replace function public.maak_eigenaar()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.dossier_leden (dossier_id, user_id, rol)
  values (new.id, new.created_by, 'eigenaar')
  on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists dossiers_eigenaar on public.dossiers;
create trigger dossiers_eigenaar after insert on public.dossiers
  for each row execute function public.maak_eigenaar();

-- Er moet altijd minstens een eigenaar overblijven.
create or replace function public.bewaak_laatste_eigenaar()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.rol = 'eigenaar'
     and (tg_op = 'DELETE' or new.rol <> 'eigenaar')
     and exists (select 1 from public.dossiers d where d.id = old.dossier_id)   -- niet bij verwijderen van het hele dossier
     and (select count(*) from public.dossier_leden l
           where l.dossier_id = old.dossier_id and l.rol = 'eigenaar' and l.user_id <> old.user_id) = 0
  then
    raise exception 'Een dossier moet minstens een eigenaar houden.' using errcode = '23514';
  end if;
  return case tg_op when 'DELETE' then old else new end;
end;
$$;
drop trigger if exists leden_laatste_eigenaar on public.dossier_leden;
create trigger leden_laatste_eigenaar before update or delete on public.dossier_leden
  for each row execute function public.bewaak_laatste_eigenaar();

-- ------------------------------------------------------------ RLS

alter table public.dossiers       enable row level security;
alter table public.dossier_leden  enable row level security;
alter table public.uitnodigingen  enable row level security;
alter table public.rapportages    enable row level security;

-- dossiers
drop policy if exists dossiers_select on public.dossiers;
create policy dossiers_select on public.dossiers for select to authenticated
  using (public.heeft_rol(id, 'lezer') or created_by = (select auth.uid()));
drop policy if exists dossiers_insert on public.dossiers;
create policy dossiers_insert on public.dossiers for insert to authenticated
  with check (created_by = (select auth.uid()));
drop policy if exists dossiers_update on public.dossiers;
create policy dossiers_update on public.dossiers for update to authenticated
  using (public.heeft_rol(id, 'bewerker')) with check (public.heeft_rol(id, 'bewerker'));
drop policy if exists dossiers_delete on public.dossiers;
create policy dossiers_delete on public.dossiers for delete to authenticated
  using (public.heeft_rol(id, 'eigenaar'));

-- leden: iedereen met toegang ziet de ledenlijst (user_id); wijzigen alleen eigenaren
drop policy if exists leden_select on public.dossier_leden;
create policy leden_select on public.dossier_leden for select to authenticated
  using (public.heeft_rol(dossier_id, 'lezer'));
drop policy if exists leden_insert on public.dossier_leden;
create policy leden_insert on public.dossier_leden for insert to authenticated
  with check (public.heeft_rol(dossier_id, 'eigenaar'));
drop policy if exists leden_update on public.dossier_leden;
create policy leden_update on public.dossier_leden for update to authenticated
  using (public.heeft_rol(dossier_id, 'eigenaar')) with check (public.heeft_rol(dossier_id, 'eigenaar'));
drop policy if exists leden_delete on public.dossier_leden;
create policy leden_delete on public.dossier_leden for delete to authenticated
  using (public.heeft_rol(dossier_id, 'eigenaar') or user_id = (select auth.uid()));

-- uitnodigingen: alleen eigenaren
drop policy if exists uitnodigingen_all on public.uitnodigingen;
create policy uitnodigingen_all on public.uitnodigingen for all to authenticated
  using (public.heeft_rol(dossier_id, 'eigenaar')) with check (public.heeft_rol(dossier_id, 'eigenaar'));

-- rapportages
drop policy if exists rapportages_select on public.rapportages;
create policy rapportages_select on public.rapportages for select to authenticated
  using (public.heeft_rol(dossier_id, 'lezer'));
drop policy if exists rapportages_insert on public.rapportages;
create policy rapportages_insert on public.rapportages for insert to authenticated
  with check (public.heeft_rol(dossier_id, 'bewerker'));
drop policy if exists rapportages_update on public.rapportages;
create policy rapportages_update on public.rapportages for update to authenticated
  using (public.heeft_rol(dossier_id, 'bewerker')) with check (public.heeft_rol(dossier_id, 'bewerker'));
drop policy if exists rapportages_delete on public.rapportages;
create policy rapportages_delete on public.rapportages for delete to authenticated
  using (public.heeft_rol(dossier_id, 'eigenaar'));

-- Tabelrechten: alleen ingelogde gebruikers, en dan nog beperkt door RLS.
revoke all on public.dossiers, public.dossier_leden, public.uitnodigingen, public.rapportages from anon, public;
grant select, insert, update, delete on public.dossiers, public.dossier_leden, public.uitnodigingen, public.rapportages to authenticated;

-- --------------------------------------------------- functies voor de app

-- Ledenlijst met e-mailadres (auth.users is zelf niet leesbaar voor de app).
create or replace function public.leden_van(d uuid)
returns table (user_id uuid, email text, rol text, is_ik boolean)
language sql stable security definer set search_path = ''
as $$
  select l.user_id, u.email::text, l.rol, l.user_id = (select auth.uid())
  from public.dossier_leden l
  join auth.users u on u.id = l.user_id
  where l.dossier_id = d and public.heeft_rol(d, 'lezer')
  order by case l.rol when 'eigenaar' then 0 when 'bewerker' then 1 else 2 end, u.email;
$$;
revoke all on function public.leden_van(uuid) from public, anon;
grant execute on function public.leden_van(uuid) to authenticated;

-- Eigenaar nodigt iemand uit per e-mail. Bestaat het account al, dan krijgt die
-- direct toegang; anders komt de toegang zodra die persoon zich aanmeldt
-- met dat adres en inlogt (zie claim_uitnodigingen).
create or replace function public.nodig_uit(d uuid, mail text, nieuwe_rol text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  m text := lower(btrim(mail));
  uid uuid;
begin
  if not public.heeft_rol(d, 'eigenaar') then
    raise exception 'Alleen een eigenaar kan mensen uitnodigen.' using errcode = '42501';
  end if;
  if nieuwe_rol not in ('eigenaar', 'bewerker', 'lezer') then
    raise exception 'Onbekende rol.' using errcode = '22023';
  end if;
  if m !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Dit is geen geldig e-mailadres.' using errcode = '22023';
  end if;
  select id into uid from auth.users where lower(email) = m and email_confirmed_at is not null limit 1;
  if uid is not null then
    insert into public.dossier_leden (dossier_id, user_id, rol) values (d, uid, nieuwe_rol)
      on conflict (dossier_id, user_id) do update set rol = excluded.rol;
    delete from public.uitnodigingen where dossier_id = d and email = m;
    return 'toegevoegd';
  end if;
  insert into public.uitnodigingen (dossier_id, email, rol) values (d, m, nieuwe_rol)
    on conflict (dossier_id, email) do update set rol = excluded.rol;
  return 'uitgenodigd';
end;
$$;
revoke all on function public.nodig_uit(uuid, text, text) from public, anon;
grant execute on function public.nodig_uit(uuid, text, text) to authenticated;

-- Wordt na elke login aangeroepen: koppelt openstaande uitnodigingen aan het
-- account, maar alleen als het e-mailadres bevestigd is.
create or replace function public.claim_uitnodigingen()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  m text;
  n integer := 0;
begin
  if uid is null then return 0; end if;
  select lower(email) into m from auth.users where id = uid and email_confirmed_at is not null;
  if m is null then return 0; end if;
  with u as (
    delete from public.uitnodigingen where email = m returning dossier_id, rol
  ), i as (
    insert into public.dossier_leden (dossier_id, user_id, rol)
    select dossier_id, uid, rol from u
    on conflict (dossier_id, user_id) do update
      set rol = case when public.dossier_leden.rol = 'eigenaar' or excluded.rol = 'eigenaar' then 'eigenaar'
                     when public.dossier_leden.rol = 'bewerker' or excluded.rol = 'bewerker' then 'bewerker'
                     else 'lezer' end
    returning 1
  )
  select count(*) into n from i;
  return n;
end;
$$;
revoke all on function public.claim_uitnodigingen() from public, anon;
grant execute on function public.claim_uitnodigingen() to authenticated;
