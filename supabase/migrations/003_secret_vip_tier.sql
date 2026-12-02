-- ============================================================================
-- MyKino: Secret (18+ Porn & Hentai) Tier + QPay Payments + Pricing Plans Setup
-- Fully idempotent & compatible with BOTH uuid and text plan IDs,
-- BOTH text[] and jsonb features, and BOTH sb_secret_* and legacy service_role keys.
-- Copy ALL lines (Ctrl+A -> Ctrl+C) and Run in Supabase SQL Editor.
-- ============================================================================

-- 1. Private helper schema & admin helper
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

-- 2. Add independent Secret VIP columns to streambert_profiles
alter table public.streambert_profiles
  add column if not exists is_secret_vip boolean not null default false,
  add column if not exists secret_vip_expiration timestamptz;

create index if not exists idx_streambert_profiles_secret_vip_exp
  on public.streambert_profiles (secret_vip_expiration)
  where is_secret_vip = true;

-- 3. Harden privilege-escalation guard trigger (SECURITY INVOKER so current_user reflects caller)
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
    or new.is_admin is distinct from old.is_admin
  ) then
    if not private.is_streambert_admin() then
      raise exception 'Insufficient privilege to modify VIP, Secret, or admin columns'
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

-- 4. Harden profile insert RLS policy so new signups cannot self-grant VIP or Secret VIP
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
    and is_admin = false
  );

-- 5. Pricing Plans columns, RLS policies, and Secret plans seed (works with uuid OR text id, text[] OR jsonb features)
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

grant select on public.streambert_pricing_plans to anon, authenticated;
grant insert, update, delete on public.streambert_pricing_plans to authenticated;

-- Mark any existing Secret-named plans as is_nsfw = true
update public.streambert_pricing_plans
set is_nsfw = true
where is_nsfw = false
  and (
    lower(coalesce(title, '')) like '%secret%'
    or lower(coalesce(title, '')) like '%18+%'
    or lower(coalesce(title, '')) like '%nsfw%'
  );

-- Seed 3 default Secret plans only if no Secret plan exists yet
do $mig$
declare
  v_id_type text;
  v_feat_type text;
  v_has_secret boolean;
begin
  select exists (
    select 1 from public.streambert_pricing_plans
    where is_nsfw = true or lower(coalesce(title, '')) like '%secret%'
  ) into v_has_secret;

  if v_has_secret then
    return;
  end if;

  select data_type into v_id_type
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'streambert_pricing_plans'
    and column_name = 'id';

  select data_type into v_feat_type
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'streambert_pricing_plans'
    and column_name = 'features';

  if v_id_type = 'uuid' and v_feat_type = 'ARRAY' then
    insert into public.streambert_pricing_plans
      (title, price, duration_value, duration_unit, features, is_recommended, is_nsfw, order_index)
    values
      ('1 Сар Secret', 9000, 1, 'months', ARRAY['Бүх 18+ Порн болон Хентай хязгааргүй үзэх','1080p Full HD өндөр чанар','Зар сурталчилгаагүй','Монгол AI хадмал орчуулга','Secret 18+ тусгай цол']::text[], false, true, 10),
      ('3 Сар Secret', 22000, 3, 'months', ARRAY['Бүх 18+ Порн болон Хентай 3 сар үзэх','1080p Full HD өндөр чанар','Зар сурталчилгаагүй','Монгол AI хадмал орчуулга','18% хэмнэлттэй']::text[], true, true, 11),
      ('1 Жил Secret', 70000, 1, 'years', ARRAY['Бүх 18+ Порн болон Хентай бүтэн жил үзэх','1080p Full HD өндөр чанар','Зар сурталчилгаагүй','Монгол AI хадмал орчуулга','Хамгийн өндөр хэмнэлт']::text[], false, true, 12);
  elsif v_id_type = 'uuid' then
    insert into public.streambert_pricing_plans
      (title, price, duration_value, duration_unit, features, is_recommended, is_nsfw, order_index)
    values
      ('1 Сар Secret', 9000, 1, 'months', '["Бүх 18+ Порн болон Хентай хязгааргүй үзэх","1080p Full HD өндөр чанар","Зар сурталчилгаагүй","Монгол AI хадмал орчуулга","Secret 18+ тусгай цол"]'::jsonb, false, true, 10),
      ('3 Сар Secret', 22000, 3, 'months', '["Бүх 18+ Порн болон Хентай 3 сар үзэх","1080p Full HD өндөр чанар","Зар сурталчилгаагүй","Монгол AI хадмал орчуулга","18% хэмнэлттэй"]'::jsonb, true, true, 11),
      ('1 Жил Secret', 70000, 1, 'years', '["Бүх 18+ Порн болон Хентай бүтэн жил үзэх","1080p Full HD өндөр чанар","Зар сурталчилгаагүй","Монгол AI хадмал орчуулга","Хамгийн өндөр хэмнэлт"]'::jsonb, false, true, 12);
  elsif v_feat_type = 'ARRAY' then
    insert into public.streambert_pricing_plans
      (id, title, price, duration_value, duration_unit, features, is_recommended, is_nsfw, order_index)
    values
      ('kat-secret-1m', '1 Сар Secret', 9000, 1, 'months', ARRAY['Бүх 18+ Порн болон Хентай хязгааргүй үзэх','1080p Full HD өндөр чанар','Зар сурталчилгаагүй','Монгол AI хадмал орчуулга','Secret 18+ тусгай цол']::text[], false, true, 10),
      ('kat-secret-3m', '3 Сар Secret', 22000, 3, 'months', ARRAY['Бүх 18+ Порн болон Хентай 3 сар үзэх','1080p Full HD өндөр чанар','Зар сурталчилгаагүй','Монгол AI хадмал орчуулга','18% хэмнэлттэй']::text[], true, true, 11),
      ('kat-secret-1y', '1 Жил Secret', 70000, 1, 'years', ARRAY['Бүх 18+ Порн болон Хентай бүтэн жил үзэх','1080p Full HD өндөр чанар','Зар сурталчилгаагүй','Монгол AI хадмал орчуулга','Хамгийн өндөр хэмнэлт']::text[], false, true, 12)
    on conflict (id) do nothing;
  else
    insert into public.streambert_pricing_plans
      (id, title, price, duration_value, duration_unit, features, is_recommended, is_nsfw, order_index)
    values
      ('kat-secret-1m', '1 Сар Secret', 9000, 1, 'months', '["Бүх 18+ Порн болон Хентай хязгааргүй үзэх","1080p Full HD өндөр чанар","Зар сурталчилгаагүй","Монгол AI хадмал орчуулга","Secret 18+ тусгай цол"]'::jsonb, false, true, 10),
      ('kat-secret-3m', '3 Сар Secret', 22000, 3, 'months', '["Бүх 18+ Порн болон Хентай 3 сар үзэх","1080p Full HD өндөр чанар","Зар сурталчилгаагүй","Монгол AI хадмал орчуулга","18% хэмнэлттэй"]'::jsonb, true, true, 11),
      ('kat-secret-1y', '1 Жил Secret', 70000, 1, 'years', '["Бүх 18+ Порн болон Хентай бүтэн жил үзэх","1080p Full HD өндөр чанар","Зар сурталчилгаагүй","Монгол AI хадмал орчуулга","Хамгийн өндөр хэмнэлт"]'::jsonb, false, true, 12)
    on conflict (id) do nothing;
  end if;
end;
$mig$;

-- 6. QPay Payments table (required for /api/qpay/create, /check, /callback)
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

grant select on public.payments to authenticated;
grant all on public.payments to service_role;

-- 7. Promo Codes table (used by VipModal & QPay discount calculations)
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

grant select, insert, update, delete on public.streambert_promo_codes to authenticated;
grant all on public.streambert_promo_codes to service_role;

-- 8. Atomic QPay fulfillment RPC (grants VIP or Secret independently; works with uuid OR text plan_id)
drop function if exists public.fulfill_vip_payment(uuid, text, integer, text);
drop function if exists public.fulfill_vip_payment(uuid, text, integer, text, boolean);

create or replace function public.fulfill_vip_payment(
  p_payment_id uuid,
  p_qpay_payment_id text default null,
  p_duration_days integer default 30,
  p_plan_title text default 'VIP',
  p_is_secret boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_payment public.payments%rowtype;
  v_profile public.streambert_profiles%rowtype;
  v_plan_is_nsfw boolean := false;
  v_is_secret boolean := coalesce(p_is_secret, false);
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
    select
      case
        when coalesce(p_is_secret, false) or lower(coalesce(pay.plan_id, '')) like '%secret%'
          then p.secret_vip_expiration
        else p.vip_expiration
      end
    into v_new_exp
    from public.streambert_profiles p
    join public.payments pay on pay.user_id = p.id
    where pay.id = p_payment_id;
    return jsonb_build_object(
      'granted', false,
      'newExpiration', v_new_exp,
      'isSecret', coalesce(p_is_secret, false)
    );
  end if;

  -- Defense-in-depth: also detect Secret tier from pricing plans table or plan_id
  if not v_is_secret then
    select coalesce(pp.is_nsfw, false)
    into v_plan_is_nsfw
    from public.streambert_pricing_plans pp
    where pp.id::text = v_payment.plan_id;

    if coalesce(v_plan_is_nsfw, false)
      or lower(coalesce(v_payment.plan_id, '')) like '%secret%'
      or lower(coalesce(v_payment.plan_id, '')) like '%nsfw%'
    then
      v_is_secret := true;
    end if;
  end if;

  select * into v_profile
  from public.streambert_profiles
  where id = v_payment.user_id
  for update;

  if v_is_secret then
    if v_profile.is_secret_vip and v_profile.secret_vip_expiration is not null and v_profile.secret_vip_expiration > now() then
      v_base_ts := v_profile.secret_vip_expiration;
    else
      v_base_ts := now();
    end if;

    v_new_exp := v_base_ts + make_interval(days => greatest(1, coalesce(p_duration_days, 30)));

    update public.streambert_profiles
    set
      is_secret_vip = true,
      secret_vip_expiration = v_new_exp,
      updated_at = now()
    where id = v_payment.user_id;
  else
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
  end if;

  insert into public.streambert_vip_grants (user_id, granted_by, package_type, price, duration_days)
  values (
    v_payment.user_id,
    v_payment.user_id,
    coalesce(p_plan_title, case when v_is_secret then 'Secret' else 'VIP' end) || ' (QPay)',
    v_payment.amount,
    greatest(1, coalesce(p_duration_days, 30))
  );

  if v_payment.promo_code is not null then
    update public.streambert_promo_codes
    set used_count = used_count + 1
    where code = v_payment.promo_code;
  end if;

  return jsonb_build_object(
    'granted', true,
    'newExpiration', v_new_exp,
    'planTitle', p_plan_title,
    'isSecret', v_is_secret
  );
end;
$fn$;

revoke execute on function public.fulfill_vip_payment(uuid, text, integer, text, boolean) from public, anon, authenticated;
grant execute on function public.fulfill_vip_payment(uuid, text, integer, text, boolean) to service_role;

-- 9. Refresh PostgREST schema cache immediately
notify pgrst, 'reload schema';
