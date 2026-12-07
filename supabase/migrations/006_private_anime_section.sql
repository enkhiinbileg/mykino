-- ============================================================================
-- UZVERSE: Private Admin-Granted Anime Section (is_anime_vip + RLS isolation)
-- Fully idempotent migration for Supabase (PostgreSQL 15+).
-- Note: The app also works immediately before running this migration via
-- admin-only `streambert_app_config` (`private_anime_access_v1`), and running
-- this SQL upgrades storage to native profile columns, migrates any existing
-- grants automatically, and enforces database-level RLS hiding of anime rows.
-- Copy ALL lines (Ctrl+A -> Ctrl+C) and Run in Supabase SQL Editor.
-- ============================================================================

-- 1. Ensure private helper schema & admin helper exist
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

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

-- 2. Add independent private Anime access columns to streambert_profiles
--    (ensure Secret VIP columns exist too in case 003 was not applied yet)
alter table public.streambert_profiles
  add column if not exists is_secret_vip boolean not null default false,
  add column if not exists secret_vip_expiration timestamptz,
  add column if not exists is_anime_vip boolean not null default false,
  add column if not exists anime_vip_expiration timestamptz;

create index if not exists idx_streambert_profiles_anime_vip_exp
  on public.streambert_profiles (anime_vip_expiration)
  where is_anime_vip = true;

-- 3. Backfill any grants saved via zero-migration fallback (`private_anime_access_v1`)
do $mig$
declare
  v_raw jsonb;
  v_key text;
  v_val jsonb;
  v_uid uuid;
  v_exp timestamptz;
begin
  select config_value into v_raw
  from public.streambert_app_config
  where config_key = 'private_anime_access_v1';

  if v_raw is not null and jsonb_typeof(v_raw) = 'object' then
    for v_key, v_val in select key, value from jsonb_each(v_raw)
    loop
      begin
        if coalesce((v_val->>'active')::boolean, false) then
          v_uid := v_key::uuid;
          v_exp := nullif(trim(coalesce(v_val->>'expiration', '')), '')::timestamptz;
          if v_exp is null or v_exp > now() then
            update public.streambert_profiles
            set
              is_anime_vip = true,
              anime_vip_expiration = case
                when is_anime_vip = true and anime_vip_expiration is null then null
                when v_exp is null then null
                when anime_vip_expiration is not null and anime_vip_expiration > v_exp then anime_vip_expiration
                else v_exp
              end,
              updated_at = now()
            where id = v_uid;
          end if;
        end if;
      exception when others then
        continue;
      end;
    end loop;

    delete from public.streambert_app_config
    where config_key = 'private_anime_access_v1';
  end if;
exception when undefined_table then
  null;
end;
$mig$;

-- 4. Private Anime access helper for RLS policies (non-exposed schema)
create or replace function private.has_streambert_anime_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $fn$
  select
    private.is_streambert_admin()
    or exists (
      select 1
      from public.streambert_profiles p
      where p.id = (select auth.uid())
        and p.is_anime_vip = true
        and (p.anime_vip_expiration is null or p.anime_vip_expiration > now())
    );
$fn$;

revoke execute on function private.has_streambert_anime_access() from public, anon;
grant execute on function private.has_streambert_anime_access() to authenticated, service_role;

-- 5. Harden privilege-escalation guard trigger (prevents self-granting VIP / Secret / Anime / Admin)
create or replace function private.guard_profile_sensitive_columns()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
begin
  -- service_role (both sb_secret_* and legacy JWT), SECURITY DEFINER RPCs, and SQL editor bypass
  if jwt_role = 'service_role'
     or current_user in ('postgres', 'supabase_admin', 'service_role') then
    return new;
  end if;

  if (
    new.is_vip is distinct from old.is_vip
    or new.vip_expiration is distinct from old.vip_expiration
    or new.is_secret_vip is distinct from old.is_secret_vip
    or new.secret_vip_expiration is distinct from old.secret_vip_expiration
    or new.is_anime_vip is distinct from old.is_anime_vip
    or new.anime_vip_expiration is distinct from old.anime_vip_expiration
    or new.is_admin is distinct from old.is_admin
  ) then
    if not private.is_streambert_admin() then
      raise exception 'Insufficient privilege to modify VIP, Secret, Anime, or admin columns'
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

-- 6. Harden profile insert RLS so new signups cannot self-grant Anime access
alter table public.streambert_profiles enable row level security;

drop policy if exists "profiles_insert_own" on public.streambert_profiles;
create policy "profiles_insert_own"
  on public.streambert_profiles for insert
  to authenticated
  with check (
    (select auth.uid()) = id
    and is_vip = false
    and vip_expiration is null
    and is_secret_vip = false
    and secret_vip_expiration is null
    and is_anime_vip = false
    and anime_vip_expiration is null
    and is_admin = false
  );

-- 7. Keep private_anime_access_v1 hidden from non-admins now that native columns exist
alter table public.streambert_app_config enable row level security;

drop policy if exists "app_config_public_select" on public.streambert_app_config;
drop policy if exists "app_config_anon_select" on public.streambert_app_config;
drop policy if exists "app_config_auth_select" on public.streambert_app_config;

create policy "app_config_anon_select"
  on public.streambert_app_config for select
  to anon
  using (config_key <> 'private_anime_access_v1');

create policy "app_config_auth_select"
  on public.streambert_app_config for select
  to authenticated
  using (
    config_key <> 'private_anime_access_v1'
    or (select private.is_streambert_admin())
  );

-- 8. Database-level RLS isolation on streambert_catalog for private Anime rows
alter table public.streambert_catalog
  add column if not exists is_hidden boolean not null default false;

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
    and not (
      'anime' = any(categories)
      and not exists (
        select 1
        from unnest(coalesce(categories, '{}'::text[])) as c
        where c in ('hentai', 'adult') or c like 'hentai\_%' escape '\'
      )
    )
  );

create policy "catalog_auth_select"
  on public.streambert_catalog for select
  to authenticated
  using (
    (select private.is_streambert_admin())
    or (
      is_hidden = false
      and not ('__hidden__' = any(categories))
      and (
        not (
          'anime' = any(categories)
          and not exists (
            select 1
            from unnest(coalesce(categories, '{}'::text[])) as c
            where c in ('hentai', 'adult') or c like 'hentai\_%' escape '\'
          )
        )
        or (select private.has_streambert_anime_access())
      )
    )
  );

-- 9. Refresh PostgREST schema cache immediately
notify pgrst, 'reload schema';
