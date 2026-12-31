// Filling in Poshmark and Mercari inside the phone app (lib/app-lister.ts): which sites, whose links
// count, and who may use it. Pure, so the rules are unit tested.

export const APP_LISTER_SITES = {
  poshmark: { name: "Poshmark", createUrl: "https://poshmark.com/create-listing", host: "poshmark.com", item: /^\/listing\/[^/]*-[0-9a-f]{24}\/?$/ },
  mercari: { name: "Mercari", createUrl: "https://www.mercari.com/sell/", host: "mercari.com", item: /^\/(us\/)?item\/m\d+\/?$/ },
} as const

export type AppListerSite = keyof typeof APP_LISTER_SITES
export const isAppListerSite = (id: string): id is AppListerSite => Object.hasOwn(APP_LISTER_SITES, id)

/**
 * The new listing's link as reported from the marketplace's page, or null. The page can send the app
 * any message it likes, so only an https link to a listing on that site is ever saved.
 */
export function listingLink(site: AppListerSite, url: unknown): string | null {
  if (typeof url !== "string") return null
  try {
    const u = new URL(url)
    const { host, item } = APP_LISTER_SITES[site]
    const onSite = u.hostname === host || u.hostname === `www.${host}`
    return u.protocol === "https:" && !u.port && onSite && item.test(u.pathname) ? `${u.origin}${u.pathname}` : null
  } catch {
    return null
  }
}

/** APP_LISTER_EMAILS: a comma list of testers, or * for every member. Unset means nobody. */
export function appListerAllowed(email: string, list = process.env.APP_LISTER_EMAILS ?? ""): boolean {
  const allowed = list.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean)
  return allowed.includes("*") || (!!email && allowed.includes(email.toLowerCase()))
}
