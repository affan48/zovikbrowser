-- Apply to a dedicated Supabase project. No desktop client calls these tables yet.
begin;

create table public.zovik_sync_consent (
  owner uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  granted_at timestamptz not null default now()
);

create table public.zovik_sync_records (
  owner uuid not null default auth.uid() references public.zovik_sync_consent(owner) on delete cascade,
  device uuid not null,
  collection text not null check (collection in (
    'history', 'searches', 'bookmarks', 'preferences', 'theme', 'tabs', 'extension_settings'
  )),
  payload jsonb not null check (jsonb_typeof(payload) in ('object', 'array') and octet_length(payload::text) <= 131072),
  updated_at timestamptz not null default now(),
  primary key (owner, device, collection)
);

alter table public.zovik_sync_consent enable row level security;
alter table public.zovik_sync_records enable row level security;
revoke all on public.zovik_sync_consent, public.zovik_sync_records from public, anon, authenticated;
grant select, insert, delete on public.zovik_sync_consent to authenticated;
grant select, insert, update, delete on public.zovik_sync_records to authenticated;

create policy own_sync_consent on public.zovik_sync_consent for all to authenticated
  using (owner = (select auth.uid()))
  with check (owner = (select auth.uid()));

create policy consented_sync_records on public.zovik_sync_records for all to authenticated
  using (owner = (select auth.uid()) and exists (
    select 1 from public.zovik_sync_consent as consent where consent.owner = zovik_sync_records.owner
  ))
  with check (owner = (select auth.uid()) and exists (
    select 1 from public.zovik_sync_consent as consent where consent.owner = zovik_sync_records.owner
  ));

commit;
