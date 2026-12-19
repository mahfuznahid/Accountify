-- Accountify single-owner cloud backup schema.
-- Configure the authorized owner email in accountify_setup through the SQL editor.

create table if not exists public.accountify_setup (
  id smallint primary key default 1 check (id = 1),
  owner_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.accountify_setup (id, owner_email)
values (1, null)
on conflict (id) do nothing;

create table if not exists public.accountify_owner (
  id smallint primary key default 1 check (id = 1),
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  claimed_at timestamptz not null default now()
);

create or replace function public.accountify_is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.accountify_owner as owner_row
      where owner_row.id = 1
        and owner_row.owner_id = auth.uid()
    );
$$;

create or replace function public.claim_accountify_owner()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_email text;
  v_authenticated_email text;
  v_confirmed_at timestamptz;
  v_claimed_owner uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in with the configured owner email first';
  end if;

  -- Serialize initial claims even while the singleton owner row is still absent.
  perform pg_catalog.pg_advisory_xact_lock(918273645);

  select pg_catalog.lower(pg_catalog.btrim(setup.owner_email))
    into v_owner_email
  from public.accountify_setup as setup
  where setup.id = 1
  for share;

  select pg_catalog.lower(user_row.email), user_row.email_confirmed_at
    into v_authenticated_email, v_confirmed_at
  from auth.users as user_row
  where user_row.id = auth.uid();

  if v_owner_email is null or v_authenticated_email is distinct from v_owner_email then
    raise exception 'This email is not configured as the Accountify owner';
  end if;

  if v_confirmed_at is null then
    raise exception 'Confirm the owner email using its magic link first';
  end if;

  select owner_row.owner_id
    into v_claimed_owner
  from public.accountify_owner as owner_row
  where owner_row.id = 1
  for update;

  if v_claimed_owner is not null and v_claimed_owner <> auth.uid() then
    raise exception 'An Accountify owner has already been initialized';
  end if;

  insert into public.accountify_owner (id, owner_id)
  values (1, auth.uid())
  on conflict (id) do nothing;

  if not public.accountify_is_owner() then
    raise exception 'An Accountify owner has already been initialized';
  end if;

  return true;
end;
$$;

create table if not exists public.account_users (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (pg_catalog.length(pg_catalog.btrim(name)) > 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  revision integer not null default 1 check (revision > 0),
  unique (owner_id, id)
);

create table if not exists public.countries (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  country_name text not null check (pg_catalog.length(pg_catalog.btrim(country_name)) > 0),
  calling_code text not null check (calling_code ~ '^([+])?[0-9]{1,5}$'),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  revision integer not null default 1 check (revision > 0),
  unique (owner_id, country_name)
);

create table if not exists public.daily_records (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  user_id uuid not null,
  record_date date not null,
  whatsapp_created integer not null default 0 check (whatsapp_created >= 0),
  whatsapp_sold integer not null default 0 check (whatsapp_sold >= 0),
  whatsapp_unit_price_cents bigint not null default 0 check (whatsapp_unit_price_cents between 0 and 9007199254740991),
  telegram_created integer not null default 0 check (telegram_created >= 0),
  telegram_sold integer not null default 0 check (telegram_sold >= 0),
  telegram_unit_price_cents bigint not null default 0 check (telegram_unit_price_cents between 0 and 9007199254740991),
  total_otp_count integer not null default 0 check (total_otp_count >= 0),
  total_otp_cost_cents bigint not null default 0 check (total_otp_cost_cents between 0 and 9007199254740991),
  whatsapp_revenue_cents bigint not null default 0 check (whatsapp_revenue_cents between 0 and 9007199254740991),
  telegram_revenue_cents bigint not null default 0 check (telegram_revenue_cents between 0 and 9007199254740991),
  total_revenue_cents bigint not null default 0 check (total_revenue_cents between 0 and 9007199254740991),
  total_cost_cents bigint not null default 0 check (total_cost_cents between 0 and 9007199254740991),
  total_profit_cents bigint not null default 0 check (total_profit_cents between -9007199254740991 and 9007199254740991),
  otp_entries jsonb not null default '[]'::jsonb
    check (pg_catalog.jsonb_typeof(otp_entries) = 'array'),
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (owner_id, user_id)
    references public.account_users(owner_id, id) on delete cascade,
  check (
    whatsapp_revenue_cents::numeric =
      whatsapp_sold::numeric * whatsapp_unit_price_cents::numeric
  ),
  check (
    telegram_revenue_cents::numeric =
      telegram_sold::numeric * telegram_unit_price_cents::numeric
  ),
  check (
    total_revenue_cents::numeric =
      whatsapp_revenue_cents::numeric + telegram_revenue_cents::numeric
  ),
  check (total_cost_cents = total_otp_cost_cents),
  check (
    total_profit_cents::numeric =
      total_revenue_cents::numeric - total_cost_cents::numeric
  )
);

comment on column public.daily_records.otp_entries is
  'Array of {id, countryId|null, countryName, callingCode, otpCount, botFee, adminFee, botFeeCents, adminFeeCents, totalCostCents}; country name/code are historical snapshots.';

create index if not exists account_users_owner_idx on public.account_users(owner_id);
create index if not exists countries_owner_idx on public.countries(owner_id);
create index if not exists daily_records_owner_date_idx on public.daily_records(owner_id, record_date desc);
create index if not exists daily_records_user_date_idx on public.daily_records(user_id, record_date desc);
create unique index if not exists daily_records_active_date_idx
  on public.daily_records(owner_id, user_id, record_date)
  where deleted_at is null;

create or replace function public.accountify_validate_daily_record()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_entry jsonb;
  v_otp_count numeric;
  v_bot_fee_cents numeric;
  v_admin_fee_cents numeric;
  v_entry_cost_cents numeric;
  v_sum_otp_count numeric := 0;
  v_sum_otp_cost_cents numeric := 0;
begin
  if pg_catalog.jsonb_typeof(new.otp_entries) is distinct from 'array' then
    raise exception using errcode = '23514', message = 'otp_entries must be a JSON array';
  end if;

  for v_entry in
    select item
    from pg_catalog.jsonb_array_elements(new.otp_entries) as elements(item)
  loop
    if pg_catalog.jsonb_typeof(v_entry) is distinct from 'object'
      or pg_catalog.jsonb_typeof(v_entry -> 'id') is distinct from 'string'
      or (
        pg_catalog.jsonb_typeof(v_entry -> 'countryId') is distinct from 'string'
        and pg_catalog.jsonb_typeof(v_entry -> 'countryId') is distinct from 'null'
      )
      or pg_catalog.jsonb_typeof(v_entry -> 'countryName') is distinct from 'string'
      or pg_catalog.jsonb_typeof(v_entry -> 'callingCode') is distinct from 'string'
      or pg_catalog.jsonb_typeof(v_entry -> 'otpCount') is distinct from 'number'
      or pg_catalog.jsonb_typeof(v_entry -> 'botFee') is distinct from 'string'
      or pg_catalog.jsonb_typeof(v_entry -> 'adminFee') is distinct from 'string'
      or pg_catalog.jsonb_typeof(v_entry -> 'botFeeCents') is distinct from 'number'
      or pg_catalog.jsonb_typeof(v_entry -> 'adminFeeCents') is distinct from 'number'
      or pg_catalog.jsonb_typeof(v_entry -> 'totalCostCents') is distinct from 'number'
    then
      raise exception using errcode = '23514', message = 'otp_entries contains an invalid entry shape';
    end if;

    if pg_catalog.length(pg_catalog.btrim(v_entry ->> 'countryName')) = 0
      or pg_catalog.length(pg_catalog.btrim(v_entry ->> 'callingCode')) = 0
      or (v_entry ->> 'callingCode') !~ '^([+])?[0-9]{1,5}$'
      or (v_entry ->> 'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or (
        pg_catalog.jsonb_typeof(v_entry -> 'countryId') = 'string'
        and (v_entry ->> 'countryId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
      or (v_entry ->> 'otpCount') !~ '^(0|[1-9][0-9]*)$'
      or (v_entry ->> 'botFeeCents') !~ '^(0|[1-9][0-9]*)$'
      or (v_entry ->> 'adminFeeCents') !~ '^(0|[1-9][0-9]*)$'
      or (v_entry ->> 'totalCostCents') !~ '^(0|[1-9][0-9]*)$'
      or (v_entry ->> 'botFee') !~ '^([0-9]+([.][0-9]{0,2})?|[.][0-9]{1,2})$'
      or (v_entry ->> 'adminFee') !~ '^([0-9]+([.][0-9]{0,2})?|[.][0-9]{1,2})$'
    then
      raise exception using errcode = '23514', message = 'otp_entries contains invalid values';
    end if;

    v_otp_count := (v_entry ->> 'otpCount')::numeric;
    v_bot_fee_cents := (v_entry ->> 'botFeeCents')::numeric;
    v_admin_fee_cents := (v_entry ->> 'adminFeeCents')::numeric;
    v_entry_cost_cents := (v_entry ->> 'totalCostCents')::numeric;

    if v_otp_count > 2147483647
      or v_bot_fee_cents > 9007199254740991
      or v_admin_fee_cents > 9007199254740991
      or v_entry_cost_cents > 9007199254740991
      or v_bot_fee_cents <> pg_catalog.round((v_entry ->> 'botFee')::numeric * 100)
      or v_admin_fee_cents <> pg_catalog.round((v_entry ->> 'adminFee')::numeric * 100)
      or v_entry_cost_cents <> v_otp_count * (v_bot_fee_cents + v_admin_fee_cents)
    then
      raise exception using errcode = '23514', message = 'otp_entries fees or totals are inconsistent';
    end if;

    v_sum_otp_count := v_sum_otp_count + v_otp_count;
    v_sum_otp_cost_cents := v_sum_otp_cost_cents + v_entry_cost_cents;
  end loop;

  if v_sum_otp_count <> new.total_otp_count::numeric
    or v_sum_otp_cost_cents <> new.total_otp_cost_cents::numeric
  then
    raise exception using errcode = '23514', message = 'OTP totals do not match otp_entries';
  end if;

  return new;
end;
$$;

create or replace function public.accountify_guard_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.revision is null or new.revision < 1 then
    raise exception using errcode = '23514', message = 'revision must be a positive integer';
  end if;

  if tg_op = 'UPDATE' then
    if new.revision < old.revision then
      return old;
    end if;

    if new.revision = old.revision
      and pg_catalog.to_jsonb(new) is distinct from pg_catalog.to_jsonb(old)
    then
      raise exception using errcode = '23514', message = 'equal revisions cannot change stored data';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists account_users_revision_guard on public.account_users;
drop trigger if exists countries_revision_guard on public.countries;
drop trigger if exists daily_records_revision_guard on public.daily_records;
drop trigger if exists daily_records_financial_validation on public.daily_records;

create trigger account_users_revision_guard
before insert or update on public.account_users
for each row execute function public.accountify_guard_revision();
create trigger countries_revision_guard
before insert or update on public.countries
for each row execute function public.accountify_guard_revision();
create trigger daily_records_revision_guard
before insert or update on public.daily_records
for each row execute function public.accountify_guard_revision();

create trigger daily_records_financial_validation
before insert or update on public.daily_records
for each row execute function public.accountify_validate_daily_record();

alter table public.accountify_setup enable row level security;
alter table public.accountify_owner enable row level security;
alter table public.account_users enable row level security;
alter table public.countries enable row level security;
alter table public.daily_records enable row level security;

revoke all on public.accountify_setup from anon, authenticated;
revoke all on public.accountify_owner from anon, authenticated;

drop policy if exists "accountify owner can read setup" on public.accountify_setup;
drop policy if exists "accountify owner manages users" on public.account_users;
drop policy if exists "accountify owner manages countries" on public.countries;
drop policy if exists "accountify owner manages records" on public.daily_records;

create policy "accountify owner manages users"
on public.account_users for all
to authenticated
using (public.accountify_is_owner() and owner_id = auth.uid())
with check (public.accountify_is_owner() and owner_id = auth.uid());

create policy "accountify owner manages countries"
on public.countries for all
to authenticated
using (public.accountify_is_owner() and owner_id = auth.uid())
with check (public.accountify_is_owner() and owner_id = auth.uid());

create policy "accountify owner manages records"
on public.daily_records for all
to authenticated
using (public.accountify_is_owner() and owner_id = auth.uid())
with check (public.accountify_is_owner() and owner_id = auth.uid());

revoke all on function public.accountify_is_owner() from public, anon;
revoke all on function public.claim_accountify_owner() from public, anon;
revoke all on function public.accountify_validate_daily_record() from public, anon, authenticated;
revoke all on function public.accountify_guard_revision() from public, anon, authenticated;
grant execute on function public.accountify_is_owner() to authenticated;
grant execute on function public.claim_accountify_owner() to authenticated;
revoke all on public.account_users, public.countries, public.daily_records from anon, authenticated;
grant select, insert, update, delete on public.account_users to authenticated;
grant select, insert, update, delete on public.countries to authenticated;
grant select, insert, update, delete on public.daily_records to authenticated;
