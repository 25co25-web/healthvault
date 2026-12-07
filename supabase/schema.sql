-- HealthVault - Supabase schema
-- Run once in: Supabase dashboard > SQL Editor > New query > paste > Run.
-- Every table has Row Level Security: a user can only see and change their own rows.

-- ---------- Profiles (one row per signed-up user) ----------
-- role: patient | doctor | hospital | lab
-- Patients sign up with username + ABHA number; doctors/hospitals/labs with a name (full_name) + type (provider_type, e.g. ENT).
create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  full_name     text,
  abha_id       text,
  blood_type    text,
  allergies     text,
  notifications boolean not null default true,
  created_at    timestamptz not null default now()
);

-- Safe to re-run: adds the sign-up columns if they are missing
alter table public.profiles add column if not exists role          text not null default 'patient';
alter table public.profiles add column if not exists username      text;
alter table public.profiles add column if not exists email         text;
alter table public.profiles add column if not exists phone         text;
alter table public.profiles add column if not exists provider_type text;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add  constraint profiles_role_check check (role in ('patient','doctor','hospital','lab'));

-- Existing users: copy their email across
update public.profiles p set email = u.email from auth.users u where u.id = p.id and p.email is null;

-- No two accounts may share a phone, user name or ABHA number
create unique index if not exists profiles_phone_key    on public.profiles (phone)         where phone is not null;
create unique index if not exists profiles_username_key on public.profiles (lower(username)) where username is not null;
create unique index if not exists profiles_abha_key     on public.profiles (abha_id)       where abha_id is not null;

-- Create the profile automatically when someone signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  r text  := coalesce(nullif(m ->> 'role', ''), 'patient');
begin
  if r not in ('patient','doctor','hospital','lab') then r := 'patient'; end if;
  insert into public.profiles (id, full_name, username, abha_id, email, phone, role, provider_type)
  values (
    new.id,
    nullif(trim(m ->> 'full_name'), ''),
    nullif(trim(m ->> 'username'), ''),
    nullif(trim(m ->> 'abha_id'), ''),
    new.email,
    nullif(trim(m ->> 'phone'), ''),
    r,
    nullif(trim(m ->> 'provider_type'), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- ---------- Sign-up / login helpers (callable before the user is signed in) ----------
-- Which detail is already taken? Returns 'username', 'phone', 'abha' or null.
create or replace function public.signup_conflict(p_username text, p_phone text, p_abha text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when nullif(p_username, '') is not null and exists (select 1 from public.profiles where lower(username) = lower(p_username)) then 'username'
    when nullif(p_phone, '')    is not null and exists (select 1 from public.profiles where phone = p_phone) then 'phone'
    when nullif(p_abha, '')     is not null and exists (select 1 from public.profiles where abha_id = p_abha) then 'abha'
    else null
  end;
$$;

-- Login with a phone number: find the email that belongs to it, then the app signs in with email + password.
create or replace function public.email_for_phone(p_phone text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select email from public.profiles where phone = p_phone limit 1;
$$;

revoke all on function public.signup_conflict(text, text, text) from public;
revoke all on function public.email_for_phone(text)             from public;
grant execute on function public.signup_conflict(text, text, text) to anon, authenticated;
grant execute on function public.email_for_phone(text)             to anon, authenticated;

-- The trigger function is internal: nobody should call it through the API
revoke all on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Family members ----------
create table if not exists public.family_members (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null,
  relation   text,
  age        int check (age between 0 and 130),
  blood_type text,
  created_at timestamptz not null default now()
);

-- ---------- Records (metadata; the file itself lives in Storage) ----------
create table if not exists public.records (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  member_id  uuid references public.family_members(id) on delete set null,
  title      text not null,
  provider   text,
  type       text not null check (type in ('Lab Report','Prescription','Radiology','Vaccination','Discharge')),
  doc_date   date not null default current_date,
  size_bytes bigint not null default 0,
  status     text,
  file_path  text,
  created_at timestamptz not null default now()
);

-- ---------- Daily check-ins ----------
create table if not exists public.checkins (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  taken_at    timestamptz not null default now(),
  temperature numeric(4,1) check (temperature between 30 and 45),
  systolic    int check (systolic between 50 and 260),
  diastolic   int check (diastolic between 30 and 160),
  blood_sugar int check (blood_sugar between 20 and 600),
  heart_rate  int check (heart_rate between 20 and 250),
  symptoms    text[] not null default '{}',
  risk_score  int,
  risk_level  text check (risk_level in ('Low','Moderate','High'))
);

-- ---------- Reminders ----------
create table if not exists public.reminders (
  id        uuid primary key default gen_random_uuid(),
  owner_id  uuid not null default auth.uid() references auth.users(id) on delete cascade,
  member_id uuid references public.family_members(id) on delete cascade,
  title     text not null,
  subtitle  text,
  due_at    timestamptz not null,
  done      boolean not null default false
);

create index if not exists family_members_owner_idx on public.family_members(owner_id);
create index if not exists records_owner_date_idx   on public.records(owner_id, doc_date desc);
create index if not exists records_member_idx       on public.records(member_id);
create index if not exists checkins_owner_time_idx  on public.checkins(owner_id, taken_at desc);
create index if not exists reminders_owner_due_idx  on public.reminders(owner_id, due_at);

-- ---------- Row Level Security ----------
alter table public.profiles       enable row level security;
alter table public.family_members enable row level security;
alter table public.records        enable row level security;
alter table public.checkins       enable row level security;
alter table public.reminders      enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists "own family" on public.family_members;
create policy "own family" on public.family_members
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- A record can only point at a family member that belongs to the same user
drop policy if exists "own records" on public.records;
create policy "own records" on public.records
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (
    owner_id = (select auth.uid())
    and (member_id is null or exists (
      select 1 from public.family_members f
      where f.id = member_id and f.owner_id = (select auth.uid())))
  );

drop policy if exists "own checkins" on public.checkins;
create policy "own checkins" on public.checkins
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists "own reminders" on public.reminders;
create policy "own reminders" on public.reminders
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (
    owner_id = (select auth.uid())
    and (member_id is null or exists (
      select 1 from public.family_members f
      where f.id = member_id and f.owner_id = (select auth.uid())))
  );

-- ---------- Storage: private bucket, files live under <user id>/ ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('records', 'records', false, 26214400)   -- 25 MB per file
on conflict (id) do nothing;

drop policy if exists "records files select" on storage.objects;
create policy "records files select" on storage.objects
  for select to authenticated
  using (bucket_id = 'records' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "records files insert" on storage.objects;
create policy "records files insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'records' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "records files delete" on storage.objects;
create policy "records files delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'records' and (storage.foldername(name))[1] = (select auth.uid())::text);


-- =====================================================================
-- Sharing + family codes (patient share codes, provider access, family links)
-- Safe to re-run.
-- =====================================================================

-- ---------- Extra columns ----------
alter table public.profiles       add column if not exists family_code    text;
alter table public.family_members add column if not exists linked_user_id uuid references auth.users(id) on delete set null;
alter table public.records        add column if not exists added_by       uuid references auth.users(id) on delete set null;

create unique index if not exists profiles_family_code_key on public.profiles (family_code) where family_code is not null;
create unique index if not exists family_linked_key on public.family_members (owner_id, linked_user_id) where linked_user_id is not null;

-- Random, hard-to-guess code (hex, upper case) from the database's secure random source
create or replace function public.new_code(n int)
returns text language sql volatile set search_path = ''
as $$ select upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, n)) $$;

-- Every profile gets a family code (new and existing)
create or replace function public.set_family_code()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.family_code is null then new.family_code := public.new_code(8); end if;
  return new;
end;
$$;
drop trigger if exists profiles_family_code on public.profiles;
create trigger profiles_family_code before insert on public.profiles
  for each row execute function public.set_family_code();
update public.profiles set family_code = public.new_code(8) where family_code is null;

-- ---------- Share codes (a patient gives one to a doctor / hospital / lab) ----------
create table if not exists public.share_codes (
  id         uuid primary key default gen_random_uuid(),
  patient_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code       text not null unique,
  expires_at timestamptz not null,
  revoked    boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.share_access (
  id          uuid primary key default gen_random_uuid(),
  code_id     uuid not null references public.share_codes(id) on delete cascade,
  patient_id  uuid not null references auth.users(id) on delete cascade,
  provider_id uuid not null references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (code_id, provider_id)
);
create index if not exists share_access_provider_idx on public.share_access (provider_id, patient_id);

alter table public.share_codes  enable row level security;
alter table public.share_access enable row level security;

-- Patients see and revoke only their own codes. They cannot insert (use create_share_code)
-- or change anything except "revoked".
drop policy if exists "own share codes" on public.share_codes;
create policy "own share codes" on public.share_codes
  for select to authenticated using (patient_id = (select auth.uid()));
drop policy if exists "revoke own share codes" on public.share_codes;
create policy "revoke own share codes" on public.share_codes
  for update to authenticated
  using (patient_id = (select auth.uid())) with check (patient_id = (select auth.uid()));
revoke insert, update, delete on public.share_codes from anon, authenticated;
grant update (revoked) on public.share_codes to authenticated;

drop policy if exists "provider sees own access" on public.share_access;
create policy "provider sees own access" on public.share_access
  for select to authenticated using (provider_id = (select auth.uid()));
revoke insert, update, delete on public.share_access from anon, authenticated;

-- Does the signed-in user currently have access to this patient's records?
create or replace function public.has_patient_access(p_patient uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.share_access a
    join public.share_codes c on c.id = a.code_id
    where a.provider_id = (select auth.uid())
      and a.patient_id  = p_patient
      and not c.revoked
      and c.expires_at > now()
  )
$$;
revoke all on function public.has_patient_access(uuid) from public, anon;
grant execute on function public.has_patient_access(uuid) to authenticated;

-- Patient: make a code valid for p_hours (1 hour to 30 days)
create or replace function public.create_share_code(p_hours int)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid()); c public.share_codes;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  if p_hours is null or p_hours < 1 or p_hours > 720 then raise exception 'Choose 1 hour to 30 days'; end if;
  insert into public.share_codes (patient_id, code, expires_at)
  values (uid, public.new_code(10), now() + make_interval(hours => p_hours))
  returning * into c;
  return jsonb_build_object('id', c.id, 'code', c.code, 'expires_at', c.expires_at);
end;
$$;

-- Doctor / hospital / lab: enter a patient's code to get access until it expires or is revoked
create or replace function public.redeem_share_code(p_code text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid()); me_role text; c public.share_codes;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select role into me_role from public.profiles where id = uid;
  if me_role is null or me_role = 'patient' then
    raise exception 'Only doctor, hospital or lab accounts can open a share code';
  end if;
  select * into c from public.share_codes
   where code = upper(trim(p_code)) and not revoked and expires_at > now();
  if not found then raise exception 'That code is invalid or has expired'; end if;
  insert into public.share_access (code_id, patient_id, provider_id)
  values (c.id, c.patient_id, uid)
  on conflict (code_id, provider_id) do nothing;
  return jsonb_build_object('patient_id', c.patient_id, 'expires_at', c.expires_at);
end;
$$;

-- Provider: patients they currently have access to
create or replace function public.my_patients()
returns table (patient_id uuid, name text, blood_type text, allergies text, abha_id text, expires_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select p.id,
         coalesce(p.full_name, p.username, 'Patient'),
         p.blood_type, p.allergies, p.abha_id,
         max(c.expires_at)
  from public.share_access a
  join public.share_codes c on c.id = a.code_id
  join public.profiles p    on p.id = a.patient_id
  where a.provider_id = (select auth.uid())
    and not c.revoked and c.expires_at > now()
  group by p.id, p.full_name, p.username, p.blood_type, p.allergies, p.abha_id
  order by max(c.expires_at) desc
$$;

-- Providers can read a patient's own (non-family) records and add records for them
drop policy if exists "provider reads shared records" on public.records;
create policy "provider reads shared records" on public.records
  for select to authenticated using (public.has_patient_access(owner_id));
drop policy if exists "provider adds shared records" on public.records;
create policy "provider adds shared records" on public.records
  for insert to authenticated
  with check (public.has_patient_access(owner_id) and added_by = (select auth.uid()) and member_id is null);

-- Providers can open and upload files in a patient's folder while access is active
drop policy if exists "provider reads shared files" on storage.objects;
create policy "provider reads shared files" on storage.objects
  for select to authenticated
  using (bucket_id = 'records'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and public.has_patient_access(((storage.foldername(name))[1])::uuid));
drop policy if exists "provider adds shared files" on storage.objects;
create policy "provider adds shared files" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'records'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and public.has_patient_access(((storage.foldername(name))[1])::uuid));

-- ---------- Family by code: link someone instantly, no approval ----------
create or replace function public.link_family_member(p_code text, p_relation text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare uid uuid := (select auth.uid()); t public.profiles; m public.family_members;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select * into t from public.profiles where family_code = upper(trim(p_code));
  if not found then raise exception 'No one has that family code'; end if;
  if t.id = uid then raise exception 'That is your own code'; end if;
  insert into public.family_members (owner_id, name, relation, linked_user_id)
  values (uid, coalesce(t.full_name, t.username, 'Family member'), nullif(trim(p_relation), ''), t.id)
  on conflict (owner_id, linked_user_id) where linked_user_id is not null do nothing
  returning * into m;
  if m.id is null then raise exception 'Already linked'; end if;
  return jsonb_build_object('id', m.id, 'name', m.name);
end;
$$;

-- Only signed-in users may call these (not anonymous visitors)
revoke all on function public.create_share_code(int)         from public, anon;
revoke all on function public.redeem_share_code(text)        from public, anon;
revoke all on function public.my_patients()                  from public, anon;
revoke all on function public.link_family_member(text, text) from public, anon;
grant execute on function public.create_share_code(int)         to authenticated;
grant execute on function public.redeem_share_code(text)        to authenticated;
grant execute on function public.my_patients()                  to authenticated;
grant execute on function public.link_family_member(text, text) to authenticated;
revoke all on function public.new_code(int)      from public, anon, authenticated;
revoke all on function public.set_family_code()  from public, anon, authenticated;
