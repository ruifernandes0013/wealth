-- Migration: fold the portfolio table into savings. Investments are now ordinary
-- types inside Savings. Run this once in the Supabase SQL editor.
--
-- Moves every row in a single statement (all or nothing). If a savings row with
-- the same user / year / month / name exists, amounts are added and notes joined.
-- Safe to re-run: moved rows are gone from portfolio. The empty table is kept.

with moved as (
  delete from portfolio returning *
)
insert into savings (id, user_id, year, month, name, amount, note, sort_order)
select id, user_id, year, month, name, amount, note, coalesce(sort_order, 0) + 100 -- after existing savings types
from moved
on conflict (user_id, year, month, name) do update set
  amount = savings.amount + excluded.amount,
  note = nullif(concat_ws(E'\n', nullif(savings.note, ''), nullif(excluded.note, '')), '');
