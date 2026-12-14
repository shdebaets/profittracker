type Filtered<T> = {
  gt(column: "id", value: string): Filtered<T>
  order(column: "id"): { limit(count: number): PromiseLike<{ data: T[] | null; error: unknown; count?: number | null }> }
}

const PAGE = 1000

/**
 * Every row of a query, however many there are. Supabase returns at most `max_rows` (1,000) a
 * request and says nothing about the rest; a bigger `.limit()` doesn't change that.
 * `query` builds the filtered query without order or limit, and must select `id`. Reads in id order
 * from the last id seen, so rows added or removed meanwhile don't shift a page, and stops at an
 * empty page, so it's right whatever the server's limit is. Select with `{ count: "exact" }` to
 * save that last empty read on pages people wait for. Throws if any page fails.
 */
export async function allRows<T extends { id: string }>(query: () => Filtered<T>): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    const last = rows.at(-1)?.id
    const { data, error, count } = await (last ? query().gt("id", last) : query()).order("id").limit(PAGE)
    if (error) throw error
    if (!data?.length) return rows
    for (const r of data) rows.push(r)
    if (count != null && data.length >= count) return rows
  }
}
