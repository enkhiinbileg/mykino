-- ============================================================================
-- UZVERSE: World-Class Support, Payment Receipt Verification & Real-Time Chat
-- Fully idempotent migration for Supabase (PostgreSQL 15+)
-- Copy ALL lines (Ctrl+A -> Ctrl+C) and Run in Supabase SQL Editor.
-- ============================================================================

-- 1. Ensure private schema & hardened admin check exist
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

-- 2. Evolve payments table to record payment_method & linked support_ticket_id
alter table if exists public.payments
  add column if not exists payment_method text not null default 'qpay',
  add column if not exists support_ticket_id uuid;

create index if not exists idx_payments_method_status
  on public.payments (payment_method, status);

-- 3. Human-friendly ticket number sequence (#UZ-1001, #UZ-1002, ...)
create sequence if not exists public.streambert_support_ticket_no_seq
  start with 1001
  increment by 1
  no minvalue
  no maxvalue
  cache 1;

grant usage, select on sequence public.streambert_support_ticket_no_seq to authenticated, service_role;

-- 4. Support Tickets table
create table if not exists public.streambert_support_tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_no bigint not null unique default nextval('public.streambert_support_ticket_no_seq'),
  user_id uuid not null references auth.users(id) on delete cascade,
  user_email text not null default '',
  user_name text not null default '',
  user_unique_id text not null default '',
  category text not null default 'payment_receipt'
    check (category in ('payment_receipt', 'payment_inquiry', 'vip_issue', 'technical', 'other')),
  status text not null default 'open'
    check (status in ('open', 'in_review', 'awaiting_user', 'resolved', 'rejected', 'closed')),
  priority text not null default 'high'
    check (priority in ('urgent', 'high', 'normal')),
  requested_tier text not null default 'vip'
    check (requested_tier in ('vip', 'secret')),
  plan_id text,
  plan_title text not null default '',
  expected_amount integer check (expected_amount is null or expected_amount >= 0),
  promo_code text,
  payment_method text not null default 'bank_transfer'
    check (payment_method in ('bank_transfer', 'qpay', 'other')),
  related_payment_id uuid references public.payments(id) on delete set null,
  qpay_invoice_id text,
  subject text not null default '',
  last_message_preview text not null default '',
  has_receipt boolean not null default false,
  ai_verification jsonb not null default '{}'::jsonb,
  duplicate_warning jsonb,
  unread_by_user integer not null default 0 check (unread_by_user >= 0),
  unread_by_admin integer not null default 1 check (unread_by_admin >= 0),
  granted_vip boolean not null default false,
  granted_tier text check (granted_tier is null or granted_tier in ('vip', 'secret')),
  granted_days integer,
  granted_expiration timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Foreign key & query performance indexes
create index if not exists idx_support_tickets_user_updated
  on public.streambert_support_tickets (user_id, last_message_at desc);

create index if not exists idx_support_tickets_admin_queue
  on public.streambert_support_tickets (status, priority, last_message_at desc);

create index if not exists idx_support_tickets_related_payment
  on public.streambert_support_tickets (related_payment_id)
  where related_payment_id is not null;

create index if not exists idx_support_tickets_resolved_by
  on public.streambert_support_tickets (resolved_by)
  where resolved_by is not null;

create index if not exists idx_support_tickets_unread_user
  on public.streambert_support_tickets (user_id)
  where unread_by_user > 0;

create index if not exists idx_support_tickets_unread_admin
  on public.streambert_support_tickets (status)
  where unread_by_admin > 0;

-- Now link payments.support_ticket_id FK if not already linked
do $mig$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'payments'
  ) and not exists (
    select 1 from pg_constraint
    where conname = 'fk_payments_support_ticket'
  ) then
    alter table public.payments
      add constraint fk_payments_support_ticket
      foreign key (support_ticket_id)
      references public.streambert_support_tickets(id)
      on delete set null;
  end if;
end;
$mig$;

create index if not exists idx_payments_support_ticket
  on public.payments (support_ticket_id)
  where support_ticket_id is not null;

-- 5. Support Messages table (2-way chat + attachments + internal admin notes)
create table if not exists public.streambert_support_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.streambert_support_tickets(id) on delete cascade,
  sender_id uuid references auth.users(id) on delete set null,
  sender_role text not null default 'user'
    check (sender_role in ('user', 'admin', 'system')),
  sender_name text not null default '',
  body text not null default '' check (char_length(body) <= 4000),
  attachments jsonb not null default '[]'::jsonb,
  is_internal_note boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_support_messages_ticket_created
  on public.streambert_support_messages (ticket_id, created_at asc);

create index if not exists idx_support_messages_sender
  on public.streambert_support_messages (sender_id)
  where sender_id is not null;

-- 6. Receipt Fingerprints table (Anti-Fraud duplicate SHA-256 & bank reference tracking)
create table if not exists public.streambert_receipt_fingerprints (
  id uuid primary key default gen_random_uuid(),
  sha256 text not null,
  transaction_ref text,
  ticket_id uuid not null references public.streambert_support_tickets(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  storage_path text not null default '',
  detected_amount integer,
  detected_bank text,
  created_at timestamptz not null default now()
);

create index if not exists idx_receipt_fp_sha256
  on public.streambert_receipt_fingerprints (sha256);

create index if not exists idx_receipt_fp_tx_ref
  on public.streambert_receipt_fingerprints (lower(transaction_ref))
  where transaction_ref is not null and transaction_ref <> '';

create index if not exists idx_receipt_fp_ticket
  on public.streambert_receipt_fingerprints (ticket_id);

create index if not exists idx_receipt_fp_user
  on public.streambert_receipt_fingerprints (user_id);

-- 7. Security & Anti-Tamper Triggers on Tickets & Messages
create or replace function private.guard_support_ticket_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
  open_count integer := 0;
begin
  if jwt_role = 'service_role'
     or current_user in ('postgres', 'supabase_admin', 'service_role')
     or private.is_streambert_admin() then
    return new;
  end if;

  -- Non-admin user cannot spoof privileged columns on insert
  new.user_id := (select auth.uid());
  new.status := 'open';
  new.granted_vip := false;
  new.granted_tier := null;
  new.granted_days := null;
  new.granted_expiration := null;
  new.resolved_by := null;
  new.resolved_at := null;
  new.ai_verification := '{}'::jsonb;
  new.unread_by_user := 0;
  new.unread_by_admin := 1;

  -- Rate-limit: max 5 active open/in_review/awaiting_user tickets per regular user
  select count(*) into open_count
  from public.streambert_support_tickets t
  where t.user_id = new.user_id
    and t.status in ('open', 'in_review', 'awaiting_user');

  if open_count >= 5 then
    raise exception 'Танд одоогоор 5 нээлттэй хүсэлт шалгагдаж байна. Өмнөх хүсэлт дотроо үргэлжлүүлэн бичнэ үү.'
      using errcode = 'P0001';
  end if;

  return new;
end;
$fn$;

revoke execute on function private.guard_support_ticket_insert() from public, anon;

drop trigger if exists trg_guard_support_ticket_insert on public.streambert_support_tickets;
create trigger trg_guard_support_ticket_insert
  before insert on public.streambert_support_tickets
  for each row
  execute function private.guard_support_ticket_insert();

create or replace function private.guard_support_ticket_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
begin
  new.updated_at := now();

  if jwt_role = 'service_role'
     or current_user in ('postgres', 'supabase_admin', 'service_role')
     or private.is_streambert_admin() then
    return new;
  end if;

  -- Regular users may ONLY mark unread_by_user = 0 or close their own ticket
  if new.user_id is distinct from old.user_id
     or new.ticket_no is distinct from old.ticket_no
     or new.granted_vip is distinct from old.granted_vip
     or new.granted_tier is distinct from old.granted_tier
     or new.granted_days is distinct from old.granted_days
     or new.granted_expiration is distinct from old.granted_expiration
     or new.resolved_by is distinct from old.resolved_by
     or new.resolved_at is distinct from old.resolved_at
     or new.ai_verification is distinct from old.ai_verification
     or new.duplicate_warning is distinct from old.duplicate_warning
     or new.expected_amount is distinct from old.expected_amount
     or new.plan_id is distinct from old.plan_id
     or new.requested_tier is distinct from old.requested_tier then
    raise exception 'Insufficient privilege to modify protected ticket fields'
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status and new.status not in ('closed', 'open') then
    raise exception 'Users can only close or reopen their own ticket'
      using errcode = '42501';
  end if;

  return new;
end;
$fn$;

revoke execute on function private.guard_support_ticket_update() from public, anon;

drop trigger if exists trg_guard_support_ticket_update on public.streambert_support_tickets;
create trigger trg_guard_support_ticket_update
  before update on public.streambert_support_tickets
  for each row
  execute function private.guard_support_ticket_update();

-- Automatically keep ticket unread counters, status transitions, and receipt flags in sync when a message arrives
create or replace function private.on_support_message_inserted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_has_att boolean := jsonb_typeof(new.attachments) = 'array' and jsonb_array_length(new.attachments) > 0;
  v_preview text := left(
    case
      when char_length(trim(coalesce(new.body, ''))) > 0 then trim(new.body)
      when v_has_att then '📎 Төлбөрийн баримт хавсаргав'
      else 'Шинэ зурвас'
    end,
    160
  );
begin
  if new.is_internal_note then
    update public.streambert_support_tickets
    set updated_at = now()
    where id = new.ticket_id;
    return new;
  end if;

  if new.sender_role = 'user' then
    update public.streambert_support_tickets
    set
      last_message_at = new.created_at,
      last_message_preview = v_preview,
      has_receipt = has_receipt or v_has_att,
      unread_by_admin = unread_by_admin + 1,
      status = case
        when status in ('awaiting_user', 'rejected', 'closed') then 'open'
        else status
      end,
      updated_at = now()
    where id = new.ticket_id;
  else
    -- Admin or system reply
    update public.streambert_support_tickets
    set
      last_message_at = new.created_at,
      last_message_preview = v_preview,
      has_receipt = has_receipt or v_has_att,
      unread_by_user = unread_by_user + 1,
      unread_by_admin = 0,
      status = case
        when new.sender_role = 'admin' and status = 'open' then 'in_review'
        else status
      end,
      updated_at = now()
    where id = new.ticket_id;
  end if;

  return new;
end;
$fn$;

revoke execute on function private.on_support_message_inserted() from public, anon;

drop trigger if exists trg_on_support_message_inserted on public.streambert_support_messages;
create trigger trg_on_support_message_inserted
  after insert on public.streambert_support_messages
  for each row
  execute function private.on_support_message_inserted();

-- 8. Enable RLS & Define Policies (InitPlan cached `(select auth.uid())` & `(select private.is_streambert_admin())`)
alter table public.streambert_support_tickets enable row level security;
alter table public.streambert_support_messages enable row level security;
alter table public.streambert_receipt_fingerprints enable row level security;

-- Tickets policies
drop policy if exists "support_tickets_select_own_or_admin" on public.streambert_support_tickets;
create policy "support_tickets_select_own_or_admin"
  on public.streambert_support_tickets for select
  to authenticated
  using ((select auth.uid()) = user_id or (select private.is_streambert_admin()));

drop policy if exists "support_tickets_insert_own" on public.streambert_support_tickets;
create policy "support_tickets_insert_own"
  on public.streambert_support_tickets for insert
  to authenticated
  with check ((select auth.uid()) = user_id or (select private.is_streambert_admin()));

drop policy if exists "support_tickets_update_own_or_admin" on public.streambert_support_tickets;
create policy "support_tickets_update_own_or_admin"
  on public.streambert_support_tickets for update
  to authenticated
  using ((select auth.uid()) = user_id or (select private.is_streambert_admin()))
  with check ((select auth.uid()) = user_id or (select private.is_streambert_admin()));

drop policy if exists "support_tickets_delete_admin" on public.streambert_support_tickets;
create policy "support_tickets_delete_admin"
  on public.streambert_support_tickets for delete
  to authenticated
  using ((select private.is_streambert_admin()));

-- Messages policies (users never see internal admin notes!)
drop policy if exists "support_messages_select_own_or_admin" on public.streambert_support_messages;
create policy "support_messages_select_own_or_admin"
  on public.streambert_support_messages for select
  to authenticated
  using (
    (select private.is_streambert_admin())
    or (
      is_internal_note = false
      and exists (
        select 1
        from public.streambert_support_tickets t
        where t.id = ticket_id
          and t.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "support_messages_insert_own_or_admin" on public.streambert_support_messages;
create policy "support_messages_insert_own_or_admin"
  on public.streambert_support_messages for insert
  to authenticated
  with check (
    (
      (select private.is_streambert_admin())
      and sender_role in ('admin', 'system')
    )
    or (
      sender_role = 'user'
      and is_internal_note = false
      and sender_id = (select auth.uid())
      and exists (
        select 1
        from public.streambert_support_tickets t
        where t.id = ticket_id
          and t.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "support_messages_delete_admin" on public.streambert_support_messages;
create policy "support_messages_delete_admin"
  on public.streambert_support_messages for delete
  to authenticated
  using ((select private.is_streambert_admin()));

-- Receipt Fingerprints policies (insertable by owner on upload, readable by admin for duplicate check)
drop policy if exists "receipt_fp_select_admin_or_own" on public.streambert_receipt_fingerprints;
create policy "receipt_fp_select_admin_or_own"
  on public.streambert_receipt_fingerprints for select
  to authenticated
  using ((select private.is_streambert_admin()) or (select auth.uid()) = user_id);

drop policy if exists "receipt_fp_insert_own_or_admin" on public.streambert_receipt_fingerprints;
create policy "receipt_fp_insert_own_or_admin"
  on public.streambert_receipt_fingerprints for insert
  to authenticated
  with check ((select auth.uid()) = user_id or (select private.is_streambert_admin()));

-- 9. Private Storage Bucket for Payment Receipts (`support-receipts`, non-public, max 8MB)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'support-receipts',
  'support-receipts',
  false,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = 8388608,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

drop policy if exists "support_receipts_select_own_or_admin" on storage.objects;
create policy "support_receipts_select_own_or_admin"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'support-receipts'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (select private.is_streambert_admin())
    )
  );

drop policy if exists "support_receipts_insert_own_or_admin" on storage.objects;
create policy "support_receipts_insert_own_or_admin"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'support-receipts'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (select private.is_streambert_admin())
    )
  );

drop policy if exists "support_receipts_delete_admin" on storage.objects;
create policy "support_receipts_delete_admin"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'support-receipts'
    and (select private.is_streambert_admin())
  );

-- 10. Atomic 1-Click Payment Approval & VIP/Secret Fulfillment RPC
create or replace function public.admin_approve_payment_ticket(
  p_ticket_id uuid,
  p_tier text default null,
  p_duration_days integer default null,
  p_plan_id text default null,
  p_plan_title text default null,
  p_amount integer default null,
  p_is_lifetime boolean default false,
  p_admin_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
  v_caller_id uuid := (select auth.uid());
  v_ticket public.streambert_support_tickets%rowtype;
  v_profile public.streambert_profiles%rowtype;
  v_is_secret boolean := false;
  v_days integer := 30;
  v_amount integer := 0;
  v_plan_id text := '';
  v_plan_title text := '';
  v_base_ts timestamptz;
  v_new_exp timestamptz;
  v_exp_label text;
  v_tier_label text;
  v_sys_msg text;
begin
  -- Strict authorization inside SECURITY DEFINER function
  if v_jwt_role <> 'service_role'
     and current_user not in ('postgres', 'supabase_admin', 'service_role')
     and not private.is_streambert_admin() then
    raise exception 'Зөвхөн админ эрхтэй хэрэглэгч төлбөр баталгаажуулах боломжтой.'
      using errcode = '42501';
  end if;

  select * into v_ticket
  from public.streambert_support_tickets
  where id = p_ticket_id
  for update;

  if not found then
    raise exception 'Хүсэлт олдсонгүй.' using errcode = 'P0002';
  end if;

  if v_ticket.granted_vip = true then
    return jsonb_build_object(
      'ok', true,
      'alreadyGranted', true,
      'tier', v_ticket.granted_tier,
      'newExpiration', v_ticket.granted_expiration
    );
  end if;

  v_plan_id := coalesce(nullif(trim(p_plan_id), ''), nullif(trim(v_ticket.plan_id), ''), 'manual-bank');
  v_is_secret :=
    case
      when p_tier = 'secret' then true
      when p_tier = 'vip' then false
      when v_ticket.requested_tier = 'secret' then true
      when lower(v_plan_id) like '%secret%' or lower(coalesce(p_plan_title, v_ticket.plan_title, '')) like '%secret%' then true
      else false
    end;

  v_tier_label := case when v_is_secret then 'Secret (18+)' else 'VIP' end;
  v_days := greatest(1, coalesce(p_duration_days, 30));
  v_amount := greatest(0, coalesce(p_amount, v_ticket.expected_amount, 0));
  v_plan_title := coalesce(
    nullif(trim(p_plan_title), ''),
    nullif(trim(v_ticket.plan_title), ''),
    case
      when coalesce(p_is_lifetime, false) then '♾️ Хугацаагүй ' || v_tier_label
      else v_days::text || ' хоног ' || v_tier_label
    end
  );

  select * into v_profile
  from public.streambert_profiles
  where id = v_ticket.user_id
  for update;

  if not found then
    raise exception 'Хэрэглэгчийн профайл олдсонгүй.' using errcode = 'P0002';
  end if;

  if coalesce(p_is_lifetime, false) then
    v_new_exp := null;
    v_days := 36500;
    v_exp_label := 'Хугацаагүй';
  else
    if v_is_secret then
      if v_profile.is_secret_vip and v_profile.secret_vip_expiration is not null and v_profile.secret_vip_expiration > now() then
        v_base_ts := v_profile.secret_vip_expiration;
      else
        v_base_ts := now();
      end if;
    else
      if v_profile.is_vip and v_profile.vip_expiration is not null and v_profile.vip_expiration > now() then
        v_base_ts := v_profile.vip_expiration;
      else
        v_base_ts := now();
      end if;
    end if;

    v_new_exp := v_base_ts + make_interval(days => v_days);
    v_exp_label := to_char(v_new_exp at time zone 'Asia/Ulaanbaatar', 'YYYY.MM.DD');
  end if;

  if v_is_secret then
    update public.streambert_profiles
    set
      is_secret_vip = true,
      secret_vip_expiration = v_new_exp,
      updated_at = now()
    where id = v_ticket.user_id;
  else
    update public.streambert_profiles
    set
      is_vip = true,
      vip_expiration = v_new_exp,
      updated_at = now()
    where id = v_ticket.user_id;
  end if;

  -- Record or complete payment row for accurate financial reporting
  if v_ticket.related_payment_id is not null then
    update public.payments
    set
      status = 'completed',
      support_ticket_id = v_ticket.id,
      updated_at = now()
    where id = v_ticket.related_payment_id;
  elsif v_amount > 0 then
    insert into public.payments (
      user_id,
      plan_id,
      amount,
      status,
      transaction_id,
      access_type,
      payment_method,
      support_ticket_id
    ) values (
      v_ticket.user_id,
      v_plan_id,
      v_amount,
      'completed',
      'SUP-' || v_ticket.ticket_no::text || '-' || floor(extract(epoch from now()))::bigint::text,
      'katdrama_vip',
      coalesce(v_ticket.payment_method, 'bank_transfer'),
      v_ticket.id
    );
  end if;

  insert into public.streambert_vip_grants (
    user_id,
    granted_by,
    package_type,
    price,
    duration_days
  ) values (
    v_ticket.user_id,
    coalesce(v_caller_id, v_ticket.user_id),
    v_plan_title || ' (Баримт #UZ-' || v_ticket.ticket_no::text || ')',
    v_amount,
    v_days
  );

  update public.streambert_support_tickets
  set
    status = 'resolved',
    granted_vip = true,
    granted_tier = case when v_is_secret then 'secret' else 'vip' end,
    granted_days = v_days,
    granted_expiration = v_new_exp,
    resolved_by = v_caller_id,
    resolved_at = now(),
    unread_by_admin = 0,
    updated_at = now()
  where id = v_ticket.id;

  v_sys_msg := '🎉 Таны төлбөрийн баримт баталгаажиж «' || v_plan_title || '» эрх амжилттай идэвхжлээ! (Хүчинтэй хугацаа: ' || v_exp_label || ')';
  if char_length(trim(coalesce(p_admin_note, ''))) > 0 then
    v_sys_msg := v_sys_msg || E'\n💬 Админы тэмдэглэл: ' || trim(p_admin_note);
  end if;

  insert into public.streambert_support_messages (
    ticket_id,
    sender_id,
    sender_role,
    sender_name,
    body,
    is_internal_note
  ) values (
    v_ticket.id,
    v_caller_id,
    'system',
    'UZVERSE Систем',
    v_sys_msg,
    false
  );

  return jsonb_build_object(
    'ok', true,
    'granted', true,
    'tier', case when v_is_secret then 'secret' else 'vip' end,
    'planTitle', v_plan_title,
    'durationDays', v_days,
    'newExpiration', v_new_exp
  );
end;
$fn$;

revoke execute on function public.admin_approve_payment_ticket(uuid, text, integer, text, text, integer, boolean, text) from public, anon;
grant execute on function public.admin_approve_payment_ticket(uuid, text, integer, text, text, integer, boolean, text) to authenticated, service_role;

-- 11. Duplicate Receipt Lookup RPC for Admin Copilot (returns matching prior tickets safely)
create or replace function public.admin_check_receipt_duplicates(
  p_ticket_id uuid,
  p_sha256 text default null,
  p_transaction_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
  v_matches jsonb := '[]'::jsonb;
begin
  if v_jwt_role <> 'service_role'
     and current_user not in ('postgres', 'supabase_admin', 'service_role')
     and not private.is_streambert_admin() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(row_to_json(m)), '[]'::jsonb)
  into v_matches
  from (
    select distinct
      t.id as ticket_id,
      t.ticket_no,
      t.user_email,
      t.user_unique_id,
      t.status,
      t.granted_vip,
      fp.sha256,
      fp.transaction_ref,
      fp.created_at
    from public.streambert_receipt_fingerprints fp
    join public.streambert_support_tickets t on t.id = fp.ticket_id
    where fp.ticket_id <> p_ticket_id
      and (
        (p_sha256 is not null and p_sha256 <> '' and fp.sha256 = p_sha256)
        or (
          p_transaction_ref is not null
          and length(trim(p_transaction_ref)) >= 4
          and lower(fp.transaction_ref) = lower(trim(p_transaction_ref))
        )
      )
    order by fp.created_at desc
    limit 5
  ) m;

  return jsonb_build_object(
    'isDuplicate', jsonb_array_length(v_matches) > 0,
    'matches', v_matches
  );
end;
$fn$;

revoke execute on function public.admin_check_receipt_duplicates(uuid, text, text) from public, anon;
grant execute on function public.admin_check_receipt_duplicates(uuid, text, text) to authenticated, service_role;

-- 12. Grants & Supabase Realtime Publication
revoke all on public.streambert_support_tickets from public, anon;
revoke all on public.streambert_support_messages from public, anon;
revoke all on public.streambert_receipt_fingerprints from public, anon;

grant select, insert, update, delete on public.streambert_support_tickets to authenticated;
grant select, insert, delete on public.streambert_support_messages to authenticated;
grant select, insert on public.streambert_receipt_fingerprints to authenticated;
grant all on public.streambert_support_tickets, public.streambert_support_messages, public.streambert_receipt_fingerprints to service_role;

do $rt$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'streambert_support_tickets'
    ) then
      alter publication supabase_realtime add table public.streambert_support_tickets;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'streambert_support_messages'
    ) then
      alter publication supabase_realtime add table public.streambert_support_messages;
    end if;
  end if;
end;
$rt$;

notify pgrst, 'reload schema';
