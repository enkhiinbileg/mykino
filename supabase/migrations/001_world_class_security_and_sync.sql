-- ============================================================================
-- MyKino World-Class Schema, Hardened RLS, Atomic Payments & Cloud Sync
-- Idempotent migration for Supabase (PostgreSQL 15+)
-- Copy ALL lines (Ctrl+A -> Ctrl+C) and run in a clean Supabase SQL Editor tab.
-- ============================================================================

-- 1. Private helper schema & admin check (non-exposed schema, search_path='')
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- 2. Profiles table (plus safe column evolution if table already existed)
create table if not exists public.streambert_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  username text,
  avatar_url text,
  unique_id text,
  is_vip boolean not null default false,
  vip_expiration timestamptz,
  is_admin boolean not null default false,
  last_seen timestamptz default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.streambert_profiles
  add column if not exists email text,
  add column if not exists full_name text,
  add column if not exists username text,
  add column if not exists avatar_url text,
  add column if not exists unique_id text,
  add column if not exists is_vip boolean not null default false,
  add column if not exists vip_expiration timestamptz,
  add column if not exists is_admin boolean not null default false,
  add column if not exists last_seen timestamptz default now(),
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_streambert_profiles_unique_id on public.streambert_profiles (unique_id);
create index if not exists idx_streambert_profiles_email on public.streambert_profiles (lower(email));
create index if not exists idx_streambert_profiles_vip_exp on public.streambert_profiles (vip_expiration) where is_vip = true;

-- Helper inside non-exposed schema checking calling user
create or replace function private.is_streambert_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $fn$
  select exists (
    select 1
    from public.streambert_profiles p
    where p.id = (select auth.uid())
      and (
        p.is_admin = true
        or lower(coalesce(p.email, '')) in ('artmongolian1@gmail.com')
      )
  );
$fn$;

revoke execute on function private.is_streambert_admin() from public, anon;
grant execute on function private.is_streambert_admin() to authenticated, service_role;

-- Trigger preventing privilege escalation on streambert_profiles
create or replace function private.guard_profile_sensitive_columns()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
begin
  -- service_role and SQL editor / superuser bypasses this guard
  if jwt_role = 'service_role' or current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  if (
    new.is_vip is distinct from old.is_vip
    or new.vip_expiration is distinct from old.vip_expiration
    or new.is_admin is distinct from old.is_admin
  ) then
    if not private.is_streambert_admin() then
      raise exception 'Insufficient privilege to modify VIP or admin columns'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$fn$;

drop trigger if exists trg_guard_profile_sensitive_columns on public.streambert_profiles;
create trigger trg_guard_profile_sensitive_columns
  before update on public.streambert_profiles
  for each row
  execute function private.guard_profile_sensitive_columns();

alter table public.streambert_profiles enable row level security;

drop policy if exists "profiles_select_own_or_admin" on public.streambert_profiles;
create policy "profiles_select_own_or_admin"
  on public.streambert_profiles for select
  to authenticated
  using ((select auth.uid()) = id or (select private.is_streambert_admin()));

drop policy if exists "profiles_insert_own" on public.streambert_profiles;
create policy "profiles_insert_own"
  on public.streambert_profiles for insert
  to authenticated
  with check (
    (select auth.uid()) = id
    and is_vip = false
    and vip_expiration is null
    and is_admin = false
  );

drop policy if exists "profiles_update_own_or_admin" on public.streambert_profiles;
create policy "profiles_update_own_or_admin"
  on public.streambert_profiles for update
  to authenticated
  using ((select auth.uid()) = id or (select private.is_streambert_admin()))
  with check ((select auth.uid()) = id or (select private.is_streambert_admin()));

-- 3. Admin Catalog table
create table if not exists public.streambert_catalog (
  item_key text primary key,
  tmdb_id bigint not null,
  media_type text not null check (media_type in ('movie', 'tv')),
  title text not null default '',
  name text not null default '',
  original_title text not null default '',
  overview text not null default '',
  poster_path text,
  backdrop_path text,
  vote_average numeric(4,2) not null default 0,
  release_date text not null default '',
  first_air_date text not null default '',
  origin_country text[] not null default '{}',
  categories text[] not null default '{featured}',
  is_hero boolean not null default false,
  is_hidden boolean not null default false,
  custom_title text not null default '',
  custom_overview text not null default '',
  custom_video_url text not null default '',
  added_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  updated_at timestamptz not null default now()
);

alter table public.streambert_catalog
  add column if not exists overview text not null default '',
  add column if not exists poster_path text,
  add column if not exists backdrop_path text,
  add column if not exists vote_average numeric(4,2) not null default 0,
  add column if not exists release_date text not null default '',
  add column if not exists first_air_date text not null default '',
  add column if not exists origin_country text[] not null default '{}',
  add column if not exists categories text[] not null default '{featured}',
  add column if not exists is_hero boolean not null default false,
  add column if not exists is_hidden boolean not null default false,
  add column if not exists custom_title text not null default '',
  add column if not exists custom_overview text not null default '',
  add column if not exists custom_video_url text not null default '',
  add column if not exists added_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_streambert_catalog_added on public.streambert_catalog (added_at desc);
create index if not exists idx_streambert_catalog_public_added
  on public.streambert_catalog (added_at desc)
  where is_hidden = false;

alter table public.streambert_catalog enable row level security;

drop policy if exists "catalog_public_select" on public.streambert_catalog;
drop policy if exists "catalog_anon_select" on public.streambert_catalog;
drop policy if exists "catalog_auth_select" on public.streambert_catalog;

create policy "catalog_anon_select"
  on public.streambert_catalog for select
  to anon
  using (
    is_hidden = false
    and not ('__hidden__' = any(categories))
  );

create policy "catalog_auth_select"
  on public.streambert_catalog for select
  to authenticated
  using (
    (is_hidden = false and not ('__hidden__' = any(categories)))
    or (select private.is_streambert_admin())
  );

drop policy if exists "catalog_admin_write" on public.streambert_catalog;
create policy "catalog_admin_write"
  on public.streambert_catalog for all
  to authenticated
  using ((select private.is_streambert_admin()))
  with check ((select private.is_streambert_admin()));

-- 4. Subtitles table
create table if not exists public.streambert_subtitles (
  sub_key text primary key,
  file_name text not null default '',
  title text not null default '',
  srt_content text not null default '',
  srt_url text not null default '',
  storage_path text,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

alter table public.streambert_subtitles
  add column if not exists file_name text not null default '',
  add column if not exists title text not null default '',
  add column if not exists srt_content text not null default '',
  add column if not exists srt_url text not null default '',
  add column if not exists storage_path text,
  add column if not exists updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint;

alter table public.streambert_subtitles enable row level security;

drop policy if exists "subtitles_public_select" on public.streambert_subtitles;
create policy "subtitles_public_select"
  on public.streambert_subtitles for select
  to anon, authenticated
  using (true);

drop policy if exists "subtitles_admin_write" on public.streambert_subtitles;
create policy "subtitles_admin_write"
  on public.streambert_subtitles for all
  to authenticated
  using ((select private.is_streambert_admin()))
  with check ((select private.is_streambert_admin()));

-- 5. Pricing Plans table
create table if not exists public.streambert_pricing_plans (
  id text primary key,
  title text not null,
  price integer not null check (price > 0),
  duration_value integer not null check (duration_value > 0),
  duration_unit text not null check (duration_unit in ('days', 'months', 'years')),
  features jsonb not null default '[]'::jsonb,
  is_recommended boolean not null default false,
  is_nsfw boolean not null default false,
  order_index integer not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.streambert_pricing_plans
  add column if not exists is_recommended boolean not null default false,
  add column if not exists is_nsfw boolean not null default false,
  add column if not exists order_index integer not null default 0,
  add column if not exists updated_at timestamptz not null default now();

alter table public.streambert_pricing_plans enable row level security;

drop policy if exists "plans_public_select" on public.streambert_pricing_plans;
create policy "plans_public_select"
  on public.streambert_pricing_plans for select
  to anon, authenticated
  using (true);

drop policy if exists "plans_admin_write" on public.streambert_pricing_plans;
create policy "plans_admin_write"
  on public.streambert_pricing_plans for all
  to authenticated
  using ((select private.is_streambert_admin()))
  with check ((select private.is_streambert_admin()));

insert into public.streambert_pricing_plans (id, title, price, duration_value, duration_unit, features, is_recommended, order_index)
values
  ('kat-plan-1m', '1 Сар VIP', 6000, 1, 'months', '["Бүх кино, драма, анимэ хязгааргүй үзэх","1080p Full HD чанар","Зар сурталчилгаагүй","Монгол AI хадмал орчуулга"]'::jsonb, false, 1),
  ('kat-plan-3m', '3 Сар VIP', 15000, 3, 'months', '["Бүх кино, драма, анимэ 3 сар үзэх","1080p Full HD чанар","Зар сурталчилгаагүй","Монгол AI хадмал орчуулга","17% хэмнэлт"]'::jsonb, true, 2),
  ('kat-plan-1y', '1 Жил VIP', 50000, 1, 'years', '["Бүх кино, драма, анимэ бүтэн жил үзэх","1080p Full HD чанар","Зар сурталчилгаагүй","VIP цол тэмдэг","2 Сар үнэгүй"]'::jsonb, false, 3)
on conflict (id) do nothing;

-- 6. VIP Grants & Payments tables
create table if not exists public.streambert_vip_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  granted_by uuid references auth.users(id) on delete set null,
  package_type text not null,
  price integer not null default 0,
  duration_days integer not null check (duration_days > 0),
  granted_at timestamptz not null default now()
);

create index if not exists idx_vip_grants_user on public.streambert_vip_grants (user_id, granted_at desc);

alter table public.streambert_vip_grants enable row level security;

drop policy if exists "vip_grants_select_own_or_admin" on public.streambert_vip_grants;
create policy "vip_grants_select_own_or_admin"
  on public.streambert_vip_grants for select
  to authenticated
  using ((select auth.uid()) = user_id or (select private.is_streambert_admin()));

drop policy if exists "vip_grants_admin_insert" on public.streambert_vip_grants;
create policy "vip_grants_admin_insert"
  on public.streambert_vip_grants for insert
  to authenticated
  with check ((select private.is_streambert_admin()));

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id text not null,
  amount integer not null check (amount > 0),
  qpay_invoice_id text,
  qpay_payment_id text,
  promo_code text,
  status text not null default 'pending' check (status in ('pending', 'completed', 'failed', 'expired')),
  transaction_id text unique,
  access_type text not null default 'katdrama_vip',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.payments
  add column if not exists qpay_invoice_id text,
  add column if not exists qpay_payment_id text,
  add column if not exists promo_code text,
  add column if not exists transaction_id text,
  add column if not exists access_type text not null default 'katdrama_vip',
  add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_payments_user_created on public.payments (user_id, created_at desc);
create index if not exists idx_payments_qpay_invoice on public.payments (qpay_invoice_id);

alter table public.payments enable row level security;

drop policy if exists "payments_select_own_or_admin" on public.payments;
create policy "payments_select_own_or_admin"
  on public.payments for select
  to authenticated
  using ((select auth.uid()) = user_id or (select private.is_streambert_admin()));

-- 7. Promo Codes (aligned with AdminOpsTab, VipModal, auth.jsx & QPay Edge Function)
create table if not exists public.streambert_promo_codes (
  id uuid not null default gen_random_uuid(),
  code text primary key,
  discount_percent integer not null default 0 check (discount_percent between 0 and 95),
  discount_amount integer not null default 0 check (discount_amount >= 0),
  bonus_days integer not null default 0 check (bonus_days >= 0),
  max_uses integer,
  used_count integer not null default 0,
  expires_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

do language plpgsql $mig$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'streambert_promo_codes' and column_name = 'active'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'streambert_promo_codes' and column_name = 'is_active'
  ) then
    alter table public.streambert_promo_codes rename column active to is_active;
  end if;
end;
$mig$;

alter table public.streambert_promo_codes
  add column if not exists id uuid not null default gen_random_uuid(),
  add column if not exists discount_percent integer not null default 0,
  add column if not exists discount_amount integer not null default 0,
  add column if not exists bonus_days integer not null default 0,
  add column if not exists max_uses integer,
  add column if not exists used_count integer not null default 0,
  add column if not exists expires_at timestamptz,
  add column if not exists is_active boolean not null default true,
  add column if not exists created_at timestamptz not null default now();

create unique index if not exists idx_promo_codes_id on public.streambert_promo_codes (id);

alter table public.streambert_promo_codes enable row level security;

drop policy if exists "promo_public_validate_select" on public.streambert_promo_codes;
create policy "promo_public_validate_select"
  on public.streambert_promo_codes for select
  to authenticated
  using (is_active = true and (expires_at is null or expires_at > now()));

drop policy if exists "promo_admin_write" on public.streambert_promo_codes;
create policy "promo_admin_write"
  on public.streambert_promo_codes for all
  to authenticated
  using ((select private.is_streambert_admin()))
  with check ((select private.is_streambert_admin()));

-- 8. Dedicated App Config & Episode Metadata tables (aligned with VipModal & aiSubtitleTranslator)
create table if not exists public.streambert_app_config (
  config_key text primary key,
  config_value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

do language plpgsql $mig$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'streambert_app_config' and column_name = 'key'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'streambert_app_config' and column_name = 'config_key'
  ) then
    alter table public.streambert_app_config rename column key to config_key;
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'streambert_app_config' and column_name = 'value'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'streambert_app_config' and column_name = 'config_value'
  ) then
    alter table public.streambert_app_config rename column value to config_value;
  end if;
end;
$mig$;

alter table public.streambert_app_config enable row level security;

drop policy if exists "app_config_public_select" on public.streambert_app_config;
create policy "app_config_public_select"
  on public.streambert_app_config for select
  to anon, authenticated
  using (true);

drop policy if exists "app_config_admin_write" on public.streambert_app_config;
create policy "app_config_admin_write"
  on public.streambert_app_config for all
  to authenticated
  using ((select private.is_streambert_admin()))
  with check ((select private.is_streambert_admin()));

create table if not exists public.streambert_episode_meta (
  tmdb_id bigint primary key,
  translations jsonb not null default '{}'::jsonb,
  glossary jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.streambert_episode_meta enable row level security;

drop policy if exists "episode_meta_public_select" on public.streambert_episode_meta;
create policy "episode_meta_public_select"
  on public.streambert_episode_meta for select
  to anon, authenticated
  using (true);

drop policy if exists "episode_meta_admin_write" on public.streambert_episode_meta;
create policy "episode_meta_admin_write"
  on public.streambert_episode_meta for all
  to authenticated
  using ((select private.is_streambert_admin()))
  with check ((select private.is_streambert_admin()));

-- 9. Cross-device Cloud Sync User Data
create table if not exists public.streambert_user_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  saved jsonb not null default '{}'::jsonb,
  saved_order jsonb not null default '[]'::jsonb,
  history jsonb not null default '[]'::jsonb,
  progress jsonb not null default '{}'::jsonb,
  watched jsonb not null default '{}'::jsonb,
  preferences jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.streambert_user_data enable row level security;

drop policy if exists "user_data_own_select" on public.streambert_user_data;
create policy "user_data_own_select"
  on public.streambert_user_data for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "user_data_own_insert" on public.streambert_user_data;
create policy "user_data_own_insert"
  on public.streambert_user_data for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "user_data_own_update" on public.streambert_user_data;
create policy "user_data_own_update"
  on public.streambert_user_data for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- 10. Comments & Broken-Link Reports (aligned with TitleCommunitySection & AdminOpsTab)
create table if not exists public.streambert_comments (
  id uuid primary key default gen_random_uuid(),
  item_key text not null,
  tmdb_id bigint,
  media_type text check (media_type in ('movie', 'tv')),
  user_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null default 'Хэрэглэгч',
  author_avatar text,
  rating smallint check (rating between 1 and 5),
  body text not null check (char_length(body) between 1 and 1500),
  created_at timestamptz not null default now()
);

do language plpgsql $mig$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'streambert_comments' and column_name = 'media_key'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'streambert_comments' and column_name = 'item_key'
  ) then
    alter table public.streambert_comments rename column media_key to item_key;
  end if;
end;
$mig$;

alter table public.streambert_comments
  add column if not exists tmdb_id bigint,
  add column if not exists media_type text;

drop index if exists public.idx_comments_media_created;
create index if not exists idx_comments_item_created on public.streambert_comments (item_key, created_at desc);

alter table public.streambert_comments enable row level security;

drop policy if exists "comments_public_select" on public.streambert_comments;
create policy "comments_public_select"
  on public.streambert_comments for select
  to anon, authenticated
  using (true);

drop policy if exists "comments_auth_insert" on public.streambert_comments;
create policy "comments_auth_insert"
  on public.streambert_comments for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "comments_own_or_admin_delete" on public.streambert_comments;
create policy "comments_own_or_admin_delete"
  on public.streambert_comments for delete
  to authenticated
  using ((select auth.uid()) = user_id or (select private.is_streambert_admin()));

create table if not exists public.streambert_reports (
  id uuid primary key default gen_random_uuid(),
  item_key text not null,
  tmdb_id bigint,
  media_type text check (media_type in ('movie', 'tv')),
  season integer,
  episode integer,
  user_id uuid references auth.users(id) on delete set null,
  reason text not null,
  note text,
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now()
);

do language plpgsql $mig$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'streambert_reports' and column_name = 'media_key'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'streambert_reports' and column_name = 'item_key'
  ) then
    alter table public.streambert_reports rename column media_key to item_key;
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'streambert_reports' and column_name = 'details'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'streambert_reports' and column_name = 'note'
  ) then
    alter table public.streambert_reports rename column details to note;
  end if;
end;
$mig$;

alter table public.streambert_reports
  add column if not exists tmdb_id bigint,
  add column if not exists media_type text,
  add column if not exists season integer,
  add column if not exists episode integer,
  add column if not exists note text;

create index if not exists idx_reports_status_created on public.streambert_reports (status, created_at desc);

alter table public.streambert_reports enable row level security;

drop policy if exists "reports_auth_insert" on public.streambert_reports;
create policy "reports_auth_insert"
  on public.streambert_reports for insert
  to authenticated
  with check ((select auth.uid()) = user_id or user_id is null);

drop policy if exists "reports_admin_manage" on public.streambert_reports;
create policy "reports_admin_manage"
  on public.streambert_reports for all
  to authenticated
  using ((select private.is_streambert_admin()))
  with check ((select private.is_streambert_admin()));

-- 11. Atomic VIP fulfillment RPC (callable ONLY by service_role)
create or replace function public.fulfill_vip_payment(
  p_payment_id uuid,
  p_qpay_payment_id text default null,
  p_duration_days integer default 30,
  p_plan_title text default 'VIP'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_payment public.payments%rowtype;
  v_profile public.streambert_profiles%rowtype;
  v_base_ts timestamptz;
  v_new_exp timestamptz;
begin
  update public.payments
  set
    status = 'completed',
    qpay_payment_id = coalesce(p_qpay_payment_id, qpay_payment_id),
    updated_at = now()
  where id = p_payment_id
    and status = 'pending'
  returning * into v_payment;

  if not found then
    select vip_expiration into v_new_exp
    from public.streambert_profiles p
    join public.payments pay on pay.user_id = p.id
    where pay.id = p_payment_id;
    return jsonb_build_object('granted', false, 'newExpiration', v_new_exp);
  end if;

  select * into v_profile
  from public.streambert_profiles
  where id = v_payment.user_id
  for update;

  if v_profile.is_vip and v_profile.vip_expiration is not null and v_profile.vip_expiration > now() then
    v_base_ts := v_profile.vip_expiration;
  else
    v_base_ts := now();
  end if;

  v_new_exp := v_base_ts + make_interval(days => greatest(1, coalesce(p_duration_days, 30)));

  update public.streambert_profiles
  set
    is_vip = true,
    vip_expiration = v_new_exp,
    updated_at = now()
  where id = v_payment.user_id;

  insert into public.streambert_vip_grants (user_id, granted_by, package_type, price, duration_days)
  values (v_payment.user_id, v_payment.user_id, coalesce(p_plan_title, 'VIP') || ' (QPay)', v_payment.amount, greatest(1, coalesce(p_duration_days, 30)));

  if v_payment.promo_code is not null then
    update public.streambert_promo_codes
    set used_count = used_count + 1
    where code = v_payment.promo_code;
  end if;

  return jsonb_build_object('granted', true, 'newExpiration', v_new_exp, 'planTitle', p_plan_title);
end;
$fn$;

revoke execute on function public.fulfill_vip_payment(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.fulfill_vip_payment(uuid, text, integer, text) to service_role;

-- 12. Storage buckets for Posters & Subtitles
insert into storage.buckets (id, name, public)
values
  ('posters', 'posters', true),
  ('subtitles', 'subtitles', true)
on conflict (id) do nothing;

drop policy if exists "media_public_read" on storage.objects;
create policy "media_public_read"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id in ('posters', 'subtitles'));

drop policy if exists "media_admin_insert" on storage.objects;
create policy "media_admin_insert"
  on storage.objects for insert
  to authenticated
  with check (bucket_id in ('posters', 'subtitles') and (select private.is_streambert_admin()));

drop policy if exists "media_admin_update" on storage.objects;
create policy "media_admin_update"
  on storage.objects for update
  to authenticated
  using (bucket_id in ('posters', 'subtitles') and (select private.is_streambert_admin()))
  with check (bucket_id in ('posters', 'subtitles') and (select private.is_streambert_admin()));

drop policy if exists "media_admin_delete" on storage.objects;
create policy "media_admin_delete"
  on storage.objects for delete
  to authenticated
  using (bucket_id in ('posters', 'subtitles') and (select private.is_streambert_admin()));

-- Grants for exposed Data API roles (payments remains select-only; fulfillment runs via service_role RPC)
grant usage on schema public to anon, authenticated;
grant select on public.streambert_catalog, public.streambert_subtitles, public.streambert_pricing_plans, public.streambert_app_config, public.streambert_episode_meta, public.streambert_comments to anon, authenticated;
grant select, insert, update on public.streambert_profiles, public.streambert_user_data to authenticated;
grant select on public.payments to authenticated;
grant select, insert on public.streambert_vip_grants to authenticated;
grant select, insert, update, delete on public.streambert_catalog, public.streambert_subtitles, public.streambert_pricing_plans, public.streambert_app_config, public.streambert_episode_meta, public.streambert_promo_codes, public.streambert_comments, public.streambert_reports to authenticated;
