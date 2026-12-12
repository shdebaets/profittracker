import "server-only"
import { EBAY_MARKETING_SCOPE } from "./mapping"

// Thin fetch wrapper around eBay's REST APIs (sandbox or production via EBAY_ENV).

/** What sellers who connected before Promoted Listings granted (marketplace_accounts.scopes is null). */
export const LEGACY_EBAY_SCOPES = [
  "https://api.ebay.com/oauth/api_scope",
  "https://api.ebay.com/oauth/api_scope/sell.inventory",
  "https://api.ebay.com/oauth/api_scope/sell.account",
  "https://api.ebay.com/oauth/api_scope/sell.fulfillment",
  "https://api.ebay.com/oauth/api_scope/commerce.identity.readonly",
]

/** Asked for on connect. A refresh may only ask for what was granted, so it uses the account's saved scopes. */
export const EBAY_SCOPES = [...LEGACY_EBAY_SCOPES, EBAY_MARKETING_SCOPE]

export const EBAY_MARKETPLACE_ID = "EBAY_US"

export function ebayConfig() {
  const sandbox = (process.env.EBAY_ENV ?? "sandbox") !== "production"
  const clientId = process.env.EBAY_CLIENT_ID
  const clientSecret = process.env.EBAY_CLIENT_SECRET
  const ruName = process.env.EBAY_RUNAME
  return {
    sandbox,
    configured: !!(clientId && clientSecret && ruName),
    clientId: clientId ?? "",
    clientSecret: clientSecret ?? "",
    ruName: ruName ?? "",
    authUrl: sandbox ? "https://auth.sandbox.ebay.com/oauth2/authorize" : "https://auth.ebay.com/oauth2/authorize",
    api: sandbox ? "https://api.sandbox.ebay.com" : "https://api.ebay.com",
    apiz: sandbox ? "https://apiz.sandbox.ebay.com" : "https://apiz.ebay.com",
    /** Seller Hub page where sellers edit their shipping, payment and return policies. */
    businessPoliciesUrl: sandbox ? "https://www.sandbox.ebay.com/bp/manage" : "https://www.ebay.com/bp/manage",
    listingUrl: (listingId: string) =>
      sandbox ? `https://sandbox.ebay.com/itm/${listingId}` : `https://www.ebay.com/itm/${listingId}`,
  }
}

export class EbayError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errors: { errorId?: number; message?: string; longMessage?: string; parameters?: { name: string; value: string }[] }[] = [],
  ) {
    super(message)
    this.name = "EbayError"
  }
  has(errorId: number) {
    return this.errors.some((e) => e.errorId === errorId)
  }
  param(name: string) {
    for (const e of this.errors) for (const p of e.parameters ?? []) if (p.name === name) return p.value
    return undefined
  }
}

export async function ebayFetch<T = unknown>(
  token: string,
  path: string,
  init: { method?: string; body?: unknown; host?: "api" | "apiz" } = {},
): Promise<T> {
  const cfg = ebayConfig()
  const res = await fetch(`${init.host === "apiz" ? cfg.apiz : cfg.api}${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      // Node's fetch defaults to "Accept-Language: *", which eBay rejects.
      "Accept-Language": "en-US",
      "Content-Language": "en-US",
      "X-EBAY-C-MARKETPLACE-ID": EBAY_MARKETPLACE_ID,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  })
  const text = await res.text()
  const json = text ? JSON.parse(text) : {}
  if (!res.ok) {
    // Bulk calls can put the reason per line (responses[].errors) instead of at the top.
    const perLine = Array.isArray(json.responses) ? json.responses.flatMap((r: { errors?: unknown[] }) => r.errors ?? []) : []
    const errors = json.errors ?? (json.error ? [{ message: json.error_description ?? json.error }] : perLine)
    if (!errors.length) console.error(`[ebay] ${res.status} with no reason on ${path.split("?")[0]}:`, text.slice(0, 500))
    const msg = errors[0]?.longMessage || errors[0]?.message || `eBay request failed (${res.status})`
    throw new EbayError(msg, res.status, errors)
  }
  return json as T
}

/** eBay refused this seller's refresh token (expired, revoked, or issued to another app): only reconnecting fixes it. */
export const isDeadRefreshToken = (e: unknown) =>
  e instanceof EbayError && e.status === 400 && /invalid_grant|refresh token/i.test(e.message)
