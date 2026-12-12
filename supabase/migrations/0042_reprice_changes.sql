-- Bulk reprice history (tracker row 287), so a run can be undone. One row per item in a run, with
-- the prices from just before it: the item's own list price and each live listing's price.
create table public.reprice_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  run_id uuid not null,
  item_id uuid not null references public.items on delete cascade,
  -- What the seller saw in the preview. from_cents is null when the item had no price yet.
  from_cents integer check (from_cents >= 0),
  to_cents integer not null check (to_cents > 0),
  list_price_before integer check (list_price_before >= 0),
  -- [{ "id": listing uuid, "priceCents": int | null }]
  listings_before jsonb not null default '[]'::jsonb check (jsonb_typeof(listings_before) = 'array'),
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  -- Sending the same batch twice must not price an item twice.
  unique (user_id, run_id, item_id)
);
create index reprice_changes_open on public.reprice_changes (user_id, created_at desc) where undone_at is null;
create index reprice_changes_item on public.reprice_changes (item_id);

alter table public.reprice_changes enable row level security;
create policy "own rows" on public.reprice_changes for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.items i where i.id = item_id and i.user_id = (select auth.uid()))
  );
