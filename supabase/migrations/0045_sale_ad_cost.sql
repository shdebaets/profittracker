-- Tracker row 355 (Paige, Dec 22 2026): "add in ad cost/promotion cost to sales".
-- What the seller paid to advertise this sale (eBay Promoted Listings fee, Poshmark/Mercari
-- promotion, a Facebook boost...), in cents for the whole sale. It comes off profit everywhere
-- (calcSale) and is its own tax line (Schedule C line 8, Advertising). 0 = none.
alter table public.items
  add column if not exists ad_cost_cents integer not null default 0
    check (ad_cost_cents >= 0 and ad_cost_cents <= 100000000);
