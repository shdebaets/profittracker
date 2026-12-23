-- Tracker row 232 (UncFlips, Dec 2026): the one-page lister asks each marketplace for what it
-- needs on top of the shared listing details. Keyed by marketplace:
--   { "poshmark": { "category": "Men > Shoes", "originalPriceCents": 12000 },
--     "mercari":  { "category": "...", "shipping": { "payer": "buyer", "method": "prepaid" } },
--     "ebay":     { "categoryId": "15709", "category": "Clothing, Shoes & Accessories > ..." } }
-- Written only through setSiteFields (zod + lib/crosslist/site-fields.ts). Covered by the items RLS
-- policies; a partial sale copies it to the sold row.
alter table public.items
  add column if not exists site_fields jsonb not null default '{}'::jsonb;
