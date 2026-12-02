-- ============================================================================
-- Separate Secret (18+ Porn & Hentai) Subscription Tier
-- Idempotent migration for Supabase (PostgreSQL 15+)
-- Copy ALL lines and run in Supabase SQL Editor.
-- ============================================================================

-- 1. Add independent Secret VIP columns to streambert_profiles
alter table public.streambert_profiles
  add column if not exists is_secret_vip boolean not null default false,
  add column if not exists secret_vip_expiration timestamptz;

create index if not exists idx_streambert_profiles_secret_vip_exp
  on public.streambert_profiles (secret_vip_expiration)
  where is_secret_vip = true;

-- 2. Harden privilege-escalation guard trigger to protect Secret VIP columns too
create or replace function private.guard_profile_sensitive_columns()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
begin
  -- service_role and SQL editor / superuser bypass this guard
  if jwt_role = 'service_role' or current_user in ('postgres', 'supabase_admin') then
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

-- 3. Harden profile insert RLS policy so new signups cannot self-grant Secret VIP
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

-- 4. Seed dedicated Secret (18+ Porn & Hentai) pricing plans
insert into public.streambert_pricing_plans (
  id,
  title,
  price,
  duration_value,
  duration_unit,
  features,
  is_recommended,
  is_nsfw,
  order_index
)
values
  (
    'kat-secret-1m',
    '1 Сар Secret',
    9000,
    1,
    'months',
    '["Бүх 18+ Порн болон Хентай хязгааргүй үзэх","1080p Full HD өндөр чанар","Зар сурталчилгаагүй","Монгол AI хадмал орчуулга","Secret 18+ тусгай цол"]'::jsonb,
    false,
    true,
    10
  ),
  (
    'kat-secret-3m',
    '3 Сар Secret',
    22000,
    3,
    'months',
    '["Бүх 18+ Порн болон Хентай 3 сар үзэх","1080p Full HD өндөр чанар","Зар сурталчилгаагүй","Монгол AI хадмал орчуулга","18% хэмнэлттэй"]'::jsonb,
    true,
    true,
    11
  ),
  (
    'kat-secret-1y',
    '1 Жил Secret',
    70000,
    1,
    'years',
    '["Бүх 18+ Порн болон Хентай бүтэн жил үзэх","1080p Full HD өндөр чанар","Зар сурталчилгаагүй","Монгол AI хадмал орчуулга","Хамгийн өндөр хэмнэлт"]'::jsonb,
    false,
    true,
    12
  )
on conflict (id) do nothing;

-- 5. Update atomic QPay fulfillment RPC to grant VIP or Secret independently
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
    where pp.id = v_payment.plan_id;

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
