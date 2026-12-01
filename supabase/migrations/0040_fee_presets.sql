-- Tracker row 119 (Paige, Nov 30 2026): Poshmark and Depop get their own fee presets
-- (Poshmark 20% / $2.95 under $15, Depop 3.3% + $0.45). Old sales keep 'poshmark_amz' and
-- 'mercari_depop' with the fee they were saved with.
alter table public.items drop constraint if exists items_platform_check;
alter table public.items add constraint items_platform_check
  check (platform in ('cash', 'card', 'mercari_depop', 'ebay', 'poshmark_amz', 'poshmark', 'depop', 'facebook', 'custom'));
