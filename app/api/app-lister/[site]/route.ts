import { appListerBundle } from "@/lib/crosslist/app-lister-bundle"
import { APP_LISTER_SITES, isAppListerSite } from "@/lib/crosslist/app-lister-sites"

// Made at build time, while extension/ is on disk; the deployed function doesn't have those files.
export const dynamic = "force-static"
export const dynamicParams = false
export const generateStaticParams = () => Object.keys(APP_LISTER_SITES).map((site) => ({ site }))

/** The fill-in code the phone app runs in its Poshmark or Mercari window (lib/app-lister.ts). */
export async function GET(_req: Request, ctx: RouteContext<"/api/app-lister/[site]">) {
  const { site } = await ctx.params
  if (!isAppListerSite(site)) return new Response("Not found", { status: 404 })
  return new Response(appListerBundle(site), { headers: { "Content-Type": "text/javascript; charset=utf-8" } })
}
