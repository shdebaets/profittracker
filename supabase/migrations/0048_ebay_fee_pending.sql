-- Row 368 (Dec 2026): an eBay order read before eBay filled in its fee was saved with a $0 fee for
-- good. Such sales are now saved with an estimate at eBay's standard rate and flagged here, and the
-- next sync re-reads the order and swaps in eBay's exact fee (lib/marketplaces/ebay/sync.ts,
-- fillPendingEbayFees).
alter table public.marketplace_sales
  add column if not exists fee_pending boolean not null default false;

create index if not exists marketplace_sales_fee_pending
  on public.marketplace_sales (user_id)
  where fee_pending;
