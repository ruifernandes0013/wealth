-- Migration: portfolio table — money put into investments (ETFs, stocks, crypto…),
-- one row per user / year / month / investment type. Not counted as spending.
-- (The older `investments` table holds extraordinary expenses, hence the new name.)
-- Run this in the Supabase SQL editor.

create table if not exists portfolio (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  year integer not null,
  month integer not null,
  name text not null,
  amount numeric(12,2) not null default 0,
  note text,
  sort_order integer default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  unique(user_id, year, month, name)
);

alter table portfolio enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'portfolio' and policyname = 'Users can manage own portfolio') then
    create policy "Users can manage own portfolio" on portfolio for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
  end if;
end $$;

-- Same tracking as the other line-item tables (see supabase-updated-tracking.sql
-- and supabase-audit-log.sql — run those first if you haven't).
drop trigger if exists trg_set_audit on portfolio;
create trigger trg_set_audit before insert or update on portfolio
for each row execute function set_audit_columns();

drop trigger if exists trg_audit on portfolio;
create trigger trg_audit after insert or update or delete on portfolio
for each row execute function audit_trigger_fn();
