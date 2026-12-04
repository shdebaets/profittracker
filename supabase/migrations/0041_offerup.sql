-- Tracker row 186 (Paige, Dec 2026): OfferUp joins the cross-lister (local pickup only).
-- Widen the two marketplace checks; existing rows are unchanged.
alter table public.marketplace_listings drop constraint if exists marketplace_listings_marketplace_check;
alter table public.marketplace_listings add constraint marketplace_listings_marketplace_check
  check (marketplace in ('ebay', 'mercari', 'facebook', 'depop', 'vinted', 'poshmark', 'etsy', 'offerup'));

alter table public.items drop constraint if exists items_sold_on_check;
alter table public.items add constraint items_sold_on_check
  check (sold_on in ('ebay', 'mercari', 'facebook', 'depop', 'vinted', 'poshmark', 'etsy', 'offerup'));
