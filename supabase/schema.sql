-- Run this once in the Supabase SQL editor.
-- Configure SUPABASE_SECRET_KEY on the app server before applying this to an existing ledger.

create table if not exists public.settings (
  id text primary key,
  opening bigint not null default 0,
  start_date text not null default '',
  sheet jsonb
);

create table if not exists public.entries (
  id text primary key,
  kind text not null,
  amount bigint not null,
  description text not null,
  date text not null,
  created_at bigint not null,
  source text
);

create table if not exists public.events (
  id text primary key,
  action text not null,
  at bigint not null,
  amount bigint not null,
  balance bigint not null,
  kind text,
  description text,
  date text,
  entry_id text,
  source text,
  previous bigint
);

create index if not exists entries_date_idx on public.entries (date);
create index if not exists events_at_idx on public.events (at desc);

alter table public.settings enable row level security;
alter table public.entries enable row level security;
alter table public.events enable row level security;

revoke all on public.settings, public.entries, public.events from public, anon, authenticated;
grant select, insert, update, delete on public.settings, public.entries, public.events to service_role;

drop policy if exists "ledger access" on public.settings;
drop policy if exists "ledger access" on public.entries;
drop policy if exists "ledger access" on public.events;
