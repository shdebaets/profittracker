/** The extension reads at most this many listing pages a run (extension/background.js). */
export const SALE_CHECK_BATCH = 100

/**
 * The next listings to check, carrying on after the last one checked and wrapping round, so a seller
 * with more than one batch gets all of them checked in turn. `list` is in id order; `after` may be gone.
 */
export function nextSaleChecks<T extends { listingId: string }>(list: T[], after: string | null, size = SALE_CHECK_BATCH): T[] {
  const start = after ? list.findIndex((l) => l.listingId > after) : 0
  return start <= 0 ? list.slice(0, size) : [...list.slice(start), ...list.slice(0, start)].slice(0, size)
}
