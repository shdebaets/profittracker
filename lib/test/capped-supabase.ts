type Row = Record<string, unknown>
type Result = { data: Row[] | Row | null; error: unknown; count?: number }

/**
 * Enough of Supabase's query builder to test reads, with its real row limit: never more than
 * `maxRows` rows an answer, with no error, whatever `.limit()` asks for. Embedded tables aren't
 * joined: put them on the row. `tables` is live, so inserts and deletes show up in it.
 */
export function cappedSupabase(tables: Record<string, Row[]>, maxRows = 1000) {
  const from = (name: string) => {
    const tests: ((r: Row) => boolean)[] = []
    const orders: { column: string; up: boolean }[] = []
    let first = 0
    let limit = Infinity
    let single = false
    let remove = false
    let counted = false
    const at = (r: Row, path: string) => path.split(".").reduce<unknown>((v, k) => (v as Row | undefined)?.[k], r)
    const keep = (t: (r: Row) => boolean) => (tests.push(t), q)
    const run = (): Result => {
      const hit = (tables[name] ?? []).filter((r) => tests.every((t) => t(r)))
      if (remove) {
        tables[name] = tables[name].filter((r) => !hit.includes(r))
        return { data: null, error: null, count: hit.length }
      }
      hit.sort((a, b) => {
        for (const { column, up } of orders) {
          const [x, y] = [a[column] as string, b[column] as string]
          if (x !== y) return (x < y ? -1 : 1) * (up ? 1 : -1)
        }
        return 0
      })
      const data = hit.slice(first, first + Math.min(limit, maxRows))
      return { data: single ? (data[0] ?? null) : data, error: null, ...(counted && { count: hit.length }) }
    }
    const q = {
      select: (_columns?: string, o?: { count?: string }) => ((counted = !!o?.count), q),
      update: () => q,
      like: (c: string, v: string) => keep((r) => String(at(r, c)).startsWith(v.replace(/%$/, ""))),
      delete: () => ((remove = true), q),
      eq: (c: string, v: unknown) => keep((r) => at(r, c) === v),
      neq: (c: string, v: unknown) => keep((r) => at(r, c) !== v),
      is: (c: string, v: unknown) => keep((r) => (at(r, c) ?? null) === v),
      in: (c: string, v: unknown[]) => keep((r) => v.includes(at(r, c))),
      not: (c: string) => keep((r) => (at(r, c) ?? null) !== null),
      gt: (c: string, v: string) => keep((r) => (at(r, c) as string) > v),
      gte: (c: string, v: string) => keep((r) => (at(r, c) as string) >= v),
      lt: (c: string, v: string) => keep((r) => (at(r, c) as string) < v),
      lte: (c: string, v: string) => keep((r) => (at(r, c) as string) <= v),
      order: (column: string, o: { ascending?: boolean } = {}) => (orders.push({ column, up: o.ascending ?? true }), q),
      limit: (n: number) => ((limit = n), q),
      range: (a: number, b: number) => ((first = a), (limit = b - a + 1), q),
      maybeSingle: () => ((single = true), q),
      then: (ok: (r: Result) => unknown) => ok(run()),
    }
    return q
  }
  return { from, storage: { from: () => ({ createSignedUrls: async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: `s:${path}` })) }) }) } }
}
