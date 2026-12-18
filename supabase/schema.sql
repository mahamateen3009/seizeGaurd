-- SeizeGuard Supabase Schema & Row-Level Security (RLS)
-- Run this script in your Supabase SQL Editor.

create extension if not exists pgcrypto;

-- 1. TABLES

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  is_guard_active boolean not null default false,
  lat double precision,
  lng double precision,
  push_subscription jsonb,
  alert_email text,
  email_alerts_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint profiles_alert_email_format_check
    check (alert_email is null or alert_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);

-- Ensure upgrades on existing databases add alert_email columns & constraint idempotently
alter table public.profiles
  add column if not exists alert_email text;

alter table public.profiles
  add column if not exists email_alerts_enabled boolean not null default false;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_alert_email_format_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_alert_email_format_check
      check (alert_email is null or alert_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
  end if;
end $$;

create table if not exists public.care_circles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) > 0),
  invite_code text not null unique check (invite_code ~ '^[A-Z0-9]{6}$'),
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.circle_members (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.care_circles(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  constraint circle_members_circle_user_unique unique (circle_id, user_id)
);

create table if not exists public.sos_events (
  id uuid primary key default gen_random_uuid(),
  triggered_by uuid not null references public.profiles(id) on delete cascade,
  circle_id uuid not null references public.care_circles(id) on delete cascade,
  lat double precision,
  lng double precision,
  trigger_type text not null check (
    trigger_type in (
      'manual_sos',
      'auto_fall',
      'erratic_touch',
      'rapid_app_switch',
      'volume_button_mash',
      'power_button_toggle',
      'manual_log'
    )
  ),
  status text not null default 'active' check (status in ('active', 'acknowledged', 'resolved')),
  acknowledged_by uuid references public.profiles(id) on delete set null,
  seizure_type text check (
    seizure_type is null or seizure_type in ('Tonic-Clonic', 'Absence', 'Focal', 'Myoclonic', 'Other')
  ),
  duration_seconds int not null default 0 check (duration_seconds >= 0),
  possible_trigger text,
  notes text not null default '',
  created_at timestamptz not null default now()
);

-- Upgrade existing sos_events table & trigger_type constraint idempotently
alter table public.sos_events
  add column if not exists seizure_type text;

alter table public.sos_events
  add column if not exists duration_seconds int not null default 0;

alter table public.sos_events
  add column if not exists possible_trigger text;

alter table public.sos_events
  add column if not exists notes text not null default '';

do $$
declare
  constraint_rec record;
begin
  for constraint_rec in
    select conname
    from pg_constraint
    where conrelid = 'public.sos_events'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%trigger_type%'
  loop
    execute format('alter table public.sos_events drop constraint %I', constraint_rec.conname);
  end loop;

  alter table public.sos_events
    add constraint sos_events_trigger_type_check
    check (
      trigger_type in (
        'manual_sos',
        'auto_fall',
        'erratic_touch',
        'rapid_app_switch',
        'volume_button_mash',
        'power_button_toggle',
        'manual_log'
      )
    );

  if not exists (
    select 1
    from pg_constraint
    where conname = 'sos_events_seizure_type_check'
      and conrelid = 'public.sos_events'::regclass
  ) then
    alter table public.sos_events
      add constraint sos_events_seizure_type_check
      check (
        seizure_type is null or seizure_type in ('Tonic-Clonic', 'Absence', 'Focal', 'Myoclonic', 'Other')
      );
  end if;
end $$;

create table if not exists public.seizure_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  circle_id uuid references public.care_circles(id) on delete set null,
  occurred_at timestamptz not null,
  duration_seconds int not null default 0 check (duration_seconds >= 0),
  source text not null check (source in ('auto_fall', 'manual_sos', 'manual_log')),
  seizure_type text check (
    seizure_type is null or seizure_type in ('Tonic-Clonic', 'Absence', 'Focal', 'Myoclonic', 'Other')
  ),
  possible_trigger text,
  notes text not null default ''
);

-- Upgrade existing seizure_logs table with metadata columns idempotently
alter table public.seizure_logs
  add column if not exists seizure_type text;

alter table public.seizure_logs
  add column if not exists possible_trigger text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'seizure_logs_seizure_type_check'
      and conrelid = 'public.seizure_logs'::regclass
  ) then
    alter table public.seizure_logs
      add constraint seizure_logs_seizure_type_check
      check (
        seizure_type is null or seizure_type in ('Tonic-Clonic', 'Absence', 'Focal', 'Myoclonic', 'Other')
      );
  end if;
end $$;

-- Indexes for fast circle and timeline queries
create index if not exists idx_circle_members_user_id on public.circle_members(user_id);
create index if not exists idx_circle_members_circle_id on public.circle_members(circle_id);
create index if not exists idx_sos_events_circle_created on public.sos_events(circle_id, created_at desc);
create index if not exists idx_seizure_logs_user_occurred on public.seizure_logs(user_id, occurred_at desc);
create index if not exists idx_seizure_logs_circle_occurred on public.seizure_logs(circle_id, occurred_at desc);

-- 2. TRIGGERS & HELPERS

create or replace function public.set_profile_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row
  execute function public.set_profile_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  derived_name text;
  raw_alert_email text;
  validated_alert_email text;
  derived_email_opt_in boolean;
begin
  derived_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'SeizeGuard Member'
  );

  raw_alert_email := nullif(lower(trim(coalesce(new.raw_user_meta_data ->> 'alert_email', ''))), '');
  if raw_alert_email is not null and raw_alert_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    validated_alert_email := raw_alert_email;
  else
    validated_alert_email := null;
  end if;

  derived_email_opt_in :=
    coalesce((new.raw_user_meta_data ->> 'email_alerts_enabled')::boolean, false)
    and validated_alert_email is not null;

  insert into public.profiles (
    id,
    full_name,
    alert_email,
    email_alerts_enabled,
    updated_at
  )
  values (
    new.id,
    derived_name,
    validated_alert_email,
    derived_email_opt_in,
    now()
  )
  on conflict (id) do update
    set full_name = case
      when coalesce(trim(public.profiles.full_name), '') = '' then excluded.full_name
      else public.profiles.full_name
    end,
    alert_email = coalesce(public.profiles.alert_email, excluded.alert_email),
    email_alerts_enabled = public.profiles.email_alerts_enabled or excluded.email_alerts_enabled,
    updated_at = now();

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- Security-definer membership helpers to prevent RLS recursion and isolate family circles
create or replace function public.is_circle_member(target_circle_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.circle_members cm
    where cm.circle_id = target_circle_id
      and cm.user_id = auth.uid()
  );
$$;

create or replace function public.shares_care_circle(other_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.circle_members cm_self
    join public.circle_members cm_other
      on cm_self.circle_id = cm_other.circle_id
    where cm_self.user_id = auth.uid()
      and cm_other.user_id = other_user_id
  );
$$;

-- Safe RPC to join a Care Circle strictly by its 6-character uppercase invite code
create or replace function public.join_circle_by_invite_code(p_invite_code text)
returns public.care_circles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(trim(coalesce(p_invite_code, '')));
  v_circle public.care_circles;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if v_code !~ '^[A-Z0-9]{6}$' then
    raise exception 'Invite code must be 6 uppercase letters or numbers';
  end if;

  select * into v_circle
  from public.care_circles
  where invite_code = v_code
  limit 1;

  if not found then
    raise exception 'No Care Circle found with invite code %', v_code;
  end if;

  insert into public.circle_members (circle_id, user_id)
  values (v_circle.id, v_uid)
  on conflict (circle_id, user_id) do nothing;

  return v_circle;
end;
$$;

revoke all on function public.is_circle_member(uuid) from public;
grant execute on function public.is_circle_member(uuid) to authenticated;

revoke all on function public.shares_care_circle(uuid) from public;
grant execute on function public.shares_care_circle(uuid) to authenticated;

revoke all on function public.join_circle_by_invite_code(text) from public;
grant execute on function public.join_circle_by_invite_code(text) to authenticated;

-- Account deletion helper: deletes auth.users row for caller, cascading to profiles,
-- created care_circles, circle_members, sos_events, and seizure_logs.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  delete from auth.users where id = v_uid;
end;
$$;

revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;

-- Safe member directory RPC for Care Circle UI: exposes ONLY non-sensitive status/location
-- fields for members who share a Care Circle with auth.uid(), never alert_email or push_subscription.
create or replace function public.get_circle_member_profiles()
returns table (
  circle_id uuid,
  user_id uuid,
  full_name text,
  is_guard_active boolean,
  lat double precision,
  lng double precision,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    cm.circle_id,
    p.id as user_id,
    p.full_name,
    p.is_guard_active,
    p.lat,
    p.lng,
    p.updated_at
  from public.circle_members cm
  join public.profiles p on p.id = cm.user_id
  where public.is_circle_member(cm.circle_id);
$$;

revoke all on function public.get_circle_member_profiles() from public;
grant execute on function public.get_circle_member_profiles() to authenticated;

-- 3. ROW-LEVEL SECURITY (RLS)

alter table public.profiles enable row level security;
alter table public.care_circles enable row level security;
alter table public.circle_members enable row level security;
alter table public.sos_events enable row level security;
alter table public.seizure_logs enable row level security;

-- PROFILES policies (strictly locked to own row so alert_email is never exposed to other users)
drop policy if exists "profiles_select_own_or_circle" on public.profiles;
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own"
  on public.profiles for delete
  to authenticated
  using (auth.uid() = id);

-- CARE CIRCLES policies
drop policy if exists "care_circles_select_member_or_creator" on public.care_circles;
create policy "care_circles_select_member_or_creator"
  on public.care_circles for select
  to authenticated
  using (created_by = auth.uid() or public.is_circle_member(id));

drop policy if exists "care_circles_insert_authenticated" on public.care_circles;
create policy "care_circles_insert_authenticated"
  on public.care_circles for insert
  to authenticated
  with check (created_by = auth.uid());

drop policy if exists "care_circles_update_creator" on public.care_circles;
create policy "care_circles_update_creator"
  on public.care_circles for update
  to authenticated
  using (created_by = auth.uid())
  with check (created_by = auth.uid());

drop policy if exists "care_circles_delete_creator" on public.care_circles;
create policy "care_circles_delete_creator"
  on public.care_circles for delete
  to authenticated
  using (created_by = auth.uid());

-- CIRCLE MEMBERS policies
drop policy if exists "circle_members_select_own_circles" on public.circle_members;
create policy "circle_members_select_own_circles"
  on public.circle_members for select
  to authenticated
  using (user_id = auth.uid() or public.is_circle_member(circle_id));

drop policy if exists "circle_members_insert_creator_self" on public.circle_members;
create policy "circle_members_insert_creator_self"
  on public.circle_members for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1
      from public.care_circles c
      where c.id = circle_id
        and c.created_by = auth.uid()
    )
  );

drop policy if exists "circle_members_delete_self_or_creator" on public.circle_members;
create policy "circle_members_delete_self_or_creator"
  on public.circle_members for delete
  to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1
      from public.care_circles c
      where c.id = circle_id
        and c.created_by = auth.uid()
    )
  );

-- SOS EVENTS policies
drop policy if exists "sos_events_select_circle" on public.sos_events;
create policy "sos_events_select_circle"
  on public.sos_events for select
  to authenticated
  using (triggered_by = auth.uid() or public.is_circle_member(circle_id));

drop policy if exists "sos_events_insert_circle_member" on public.sos_events;
create policy "sos_events_insert_circle_member"
  on public.sos_events for insert
  to authenticated
  with check (triggered_by = auth.uid() and public.is_circle_member(circle_id));

drop policy if exists "sos_events_update_circle_member" on public.sos_events;
create policy "sos_events_update_circle_member"
  on public.sos_events for update
  to authenticated
  using (triggered_by = auth.uid() or public.is_circle_member(circle_id))
  with check (triggered_by = auth.uid() or public.is_circle_member(circle_id));

-- SEIZURE LOGS policies
drop policy if exists "seizure_logs_select_own_or_circle" on public.seizure_logs;
create policy "seizure_logs_select_own_or_circle"
  on public.seizure_logs for select
  to authenticated
  using (
    user_id = auth.uid()
    or (circle_id is not null and public.is_circle_member(circle_id))
  );

drop policy if exists "seizure_logs_insert_own_or_circle" on public.seizure_logs;
create policy "seizure_logs_insert_own_or_circle"
  on public.seizure_logs for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and (circle_id is null or public.is_circle_member(circle_id))
  );

drop policy if exists "seizure_logs_update_own_or_circle" on public.seizure_logs;
create policy "seizure_logs_update_own_or_circle"
  on public.seizure_logs for update
  to authenticated
  using (
    user_id = auth.uid()
    or (circle_id is not null and public.is_circle_member(circle_id))
  )
  with check (
    user_id = auth.uid()
    or (circle_id is not null and public.is_circle_member(circle_id))
  );

drop policy if exists "seizure_logs_delete_own" on public.seizure_logs;
create policy "seizure_logs_delete_own"
  on public.seizure_logs for delete
  to authenticated
  using (user_id = auth.uid());

-- 4. REALTIME PUBLICATION
-- Ensure sos_events, profiles, and circle_members broadcast live changes.
do $$
declare
  tbl text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array array['profiles', 'circle_members', 'sos_events', 'seizure_logs'] loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', tbl);
      end if;
    end loop;
  end if;
end $$;

