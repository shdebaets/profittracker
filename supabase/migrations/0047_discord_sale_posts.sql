-- Opt-in posts of a seller's sales to the FlipLedger Discord success channel (UncFlips, Dec 23 2026).

-- Per seller, off by default. discord_sales_since is when they last turned it on: synced sales
-- from before then are never posted, so turning it on doesn't post old sales.
alter table public.settings
  add column if not exists discord_sales boolean not null default false,
  add column if not exists discord_sales_profit boolean not null default false,
  add column if not exists discord_sales_since timestamptz;

-- One row per sold item row that was considered for a post, claimed before posting, so a sale is
-- never posted twice (two syncs, a double tap). Also the daily cap's count. Service role only.
create table if not exists public.discord_sale_posts (
  item_id uuid primary key references public.items (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'posted', 'failed', 'capped')),
  error text,
  created_at timestamptz not null default now(),
  posted_at timestamptz
);
create index if not exists discord_sale_posts_user_created on public.discord_sale_posts (user_id, created_at desc);
alter table public.discord_sale_posts enable row level security;
-- No policies: only the server (service role) reads or writes it.
