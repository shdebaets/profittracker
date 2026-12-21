-- Tracker rows 332, 334, 335 (Dec 2026).

-- 332: the seller's own eBay final value fee rate (a fraction, e.g. 0.127 for store subscribers).
-- Null = eBay's standard rate (13.6%). Used for sales logged or imported by hand; synced eBay
-- sales keep eBay's real fee.
alter table public.settings
  add column if not exists ebay_fee_pct numeric(6, 5)
    check (ebay_fee_pct is null or (ebay_fee_pct >= 0 and ebay_fee_pct <= 0.3));

-- 335: a price per marketplace before it's listed there, in cents: {"poshmark": 2500, ...}.
-- A site without one uses list_price_cents. Once listed, marketplace_listings.price_cents is the price.
alter table public.items
  add column if not exists site_prices jsonb not null default '{}'::jsonb;

-- 334: the packed parcel, so the eBay form and the other sites' kits can show weight and box size.
alter table public.items
  add column if not exists package_weight_oz numeric(7, 1) check (package_weight_oz is null or package_weight_oz > 0),
  add column if not exists package_length_in numeric(5, 1) check (package_length_in is null or package_length_in > 0),
  add column if not exists package_width_in numeric(5, 1) check (package_width_in is null or package_width_in > 0),
  add column if not exists package_height_in numeric(5, 1) check (package_height_in is null or package_height_in > 0);
