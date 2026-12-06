-- ============================================================================
-- UZVERSE: Admin Activity Logs (Daily Hentai & Episode Additions per Admin)
-- Fully idempotent migration for Supabase (PostgreSQL 15+).
-- Optional: Admin Report already works immediately via Supabase sync, and
-- running this migration upgrades storage to a dedicated admin-only table.
-- ============================================================================

create table if not exists public.streambert_admin_activity_logs (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references auth.users(id) on delete cascade,
  admin_name text not null default '',
  event_date date not null default current_date,
  action_type text not null check (action_type in ('hentai_add', 'episode_add')),
  target_key text not null,
  tmdb_id bigint,
  media_type text not null default 'tv' check (media_type in ('tv', 'movie')),
  title text not null default '',
  season integer,
  episode integer,
  sources text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_admin_activity_actor_target unique (admin_id, action_type, target_key)
);

create index if not exists idx_admin_activity_date_admin
  on public.streambert_admin_activity_logs (event_date desc, admin_id);

create index if not exists idx_admin_activity_created
  on public.streambert_admin_activity_logs (created_at desc);

alter table public.streambert_admin_activity_logs enable row level security;

revoke all on public.streambert_admin_activity_logs from public, anon;
grant select, insert, update, delete on public.streambert_admin_activity_logs to authenticated;

drop policy if exists "admin_activity_select_admin" on public.streambert_admin_activity_logs;
create policy "admin_activity_select_admin"
  on public.streambert_admin_activity_logs for select
  to authenticated
  using ((select private.is_streambert_admin()));

drop policy if exists "admin_activity_insert_admin" on public.streambert_admin_activity_logs;
create policy "admin_activity_insert_admin"
  on public.streambert_admin_activity_logs for insert
  to authenticated
  with check (
    (select private.is_streambert_admin())
    and admin_id = (select auth.uid())
  );

drop policy if exists "admin_activity_update_admin" on public.streambert_admin_activity_logs;
create policy "admin_activity_update_admin"
  on public.streambert_admin_activity_logs for update
  to authenticated
  using (
    (select private.is_streambert_admin())
    and admin_id = (select auth.uid())
  )
  with check (
    (select private.is_streambert_admin())
    and admin_id = (select auth.uid())
  );

drop policy if exists "admin_activity_delete_admin" on public.streambert_admin_activity_logs;
create policy "admin_activity_delete_admin"
  on public.streambert_admin_activity_logs for delete
  to authenticated
  using ((select private.is_streambert_admin()));
