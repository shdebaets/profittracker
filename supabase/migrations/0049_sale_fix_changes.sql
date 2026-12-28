-- "Fix past sales" history (tracker row 368), so a run can be undone. One row per sale in a run,
-- with its fee, fee preset and label from just before the change and what they were set to.
create table if not exists public.sale_fix_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  run_id uuid not null,
  item_id uuid not null references public.items on delete cascade,
  -- { platform, fee_pct, fee_fixed_cents, label_cost_cents }
  before jsonb not null check (jsonb_typeof(before) = 'object'),
  after jsonb not null check (jsonb_typeof(after) = 'object'),
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  -- Sending the same batch twice must not change a sale twice.
  unique (user_id, run_id, item_id)
);
create index if not exists sale_fix_changes_open on public.sale_fix_changes (user_id, created_at desc) where undone_at is null;
create index if not exists sale_fix_changes_item on public.sale_fix_changes (item_id);

alter table public.sale_fix_changes enable row level security;
create policy "own rows" on public.sale_fix_changes for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.items i where i.id = item_id and i.user_id = (select auth.uid()))
  );
