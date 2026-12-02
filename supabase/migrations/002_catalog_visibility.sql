-- ============================================================================
-- Catalog Site Visibility Control (is_hidden) + Role-Aware RLS Policies
-- Idempotent migration for Supabase (PostgreSQL 15+)
-- Optional enhancement: the app also works without running this migration via
-- automatic category marker fallback, and running this enables native column
-- storage + database-level RLS filtering of hidden/draft titles.
-- ============================================================================

alter table public.streambert_catalog
  add column if not exists is_hidden boolean not null default false;

-- Backfill any items hidden prior to adding the is_hidden column
update public.streambert_catalog
set
  is_hidden = true,
  is_hero = false,
  categories = coalesce(
    nullif(array_remove(categories, '__hidden__'), '{}'::text[]),
    array['featured']::text[]
  )
where '__hidden__' = any(categories);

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
