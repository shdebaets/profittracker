import type { Metadata } from "next"
import Link from "next/link"
import { Logo, Wordmark } from "@/components/logo"

export const metadata: Metadata = { title: "Privacy policy · FlipLedger" }

// Public (see PUBLIC_PATHS in proxy.ts): the Chrome Web Store listing links here.
// Keep it in step with what the app and extension actually do.
export default function PrivacyPage() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-10 text-sm leading-relaxed">
      <Link href="/" className="flex items-center gap-2 self-start">
        <Logo size={32} /> <Wordmark height={22} />
      </Link>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Privacy policy</h1>
        <p className="text-muted-foreground">Last updated December 31, 2026</p>
      </div>

      <Section title="What FlipLedger stores">
        <p>FlipLedger keeps the records you enter so it can track your profit and your listings:</p>
        <ul className="list-disc pl-5">
          <li>Your email address, and your Whop user ID and username, to sign you in and check your membership.</li>
          <li>Your items, photos, costs, sales, expenses and settings.</li>
          <li>Your marketplace listings: which sites an item is listed on, the listing links and prices.</li>
          <li>If you connect eBay, the access tokens eBay gives us, stored encrypted. We never see your eBay password.</li>
        </ul>
        <p>
          Your data is private to your account. Other FlipLedger users can&apos;t see it unless you choose to share it: joining the
          leaderboard shows the name you pick and your totals, and posting to Discord is described below.
        </p>
      </Section>

      {/* Matches lib/gps-trip.ts; the App Store and Google Play privacy answers rely on it. */}
      <Section id="location" title="Location, for GPS mileage trips">
        <p>
          If you start a GPS trip on the Expenses page, FlipLedger uses your device&apos;s precise location to measure the miles you drive.
          It asks for permission first, and only uses your location while a trip is running and FlipLedger is open, never in the background.
        </p>
        <p>
          The distance is worked out on your device, and your route isn&apos;t saved. When you stop the trip, FlipLedger saves the miles,
          date, purpose, and the start and end points (rounded to about 11 meters) to your mileage log. We don&apos;t use your location for
          anything else or share it for advertising.
        </p>
        <p>
          You can turn location off in your device&apos;s settings and type trips in yourself, and you can delete any saved trip.
        </p>
      </Section>

      <Section title="The FlipLedger Lister Chrome extension">
        <p>The extension fills in and manages listings on Facebook Marketplace, Poshmark and Mercari for you, in your own browser. It:</p>
        <ul className="list-disc pl-5">
          <li>Opens and reads those sites only when you start something from FlipLedger (list, delist, import), or to check whether your own listings have sold while FlipLedger is open.</li>
          <li>Sends FlipLedger only what it needs for that: the link and status of your listings, and the details of listings you choose to import.</li>
          <li>Downloads your item photos from FlipLedger&apos;s storage to put them into the listing form.</li>
          <li>Saves its in-progress tasks in your browser and deletes them when they finish.</li>
        </ul>
        <p>It never reads or stores your marketplace passwords, messages, or your browsing on other sites, and it doesn&apos;t track you.</p>
      </Section>

      <Section title="Listing on Poshmark and Mercari in the phone app">
        <p>
          If this is turned on for your account, the app can open Poshmark or Mercari in a window inside FlipLedger and fill in your listing with the
          details and photos you saved. You sign in to the marketplace yourself, and that sign-in stays on your phone: FlipLedger never reads or stores
          your marketplace password. You publish the listing, and FlipLedger saves its link.
        </p>
      </Section>

      {/* Every outside service that gets member data. Add a new one here in the same PR. */}
      <Section id="sharing" title="Who we share it with">
        <p>We don&apos;t sell your data or use it for advertising. We share only what each of these services needs to do its part:</p>
        <ul className="list-disc pl-5">
          <li><b>Supabase</b> and <b>Vercel</b> host FlipLedger: the database and photos, and the app.</li>
          <li><b>Whop</b> signs you in and tells us whether your membership is active. We never see your Whop password.</li>
          <li>
            <b>Anthropic</b> (the Claude AI) gets the item photos and title when you ask FlipLedger to write a listing, the photo when you
            look up a product by picture, and product names and marketplace listing titles to match prices and estimate package sizes. We
            don&apos;t send your name or email with them.
          </li>
          <li><b>eBay</b> gets the listing details and photos you choose to list, and product searches when you check prices.</li>
          <li><b>OpenWeb Ninja</b> gets product searches, to find sold prices. They don&apos;t include anything about you.</li>
          <li><b>Resend</b> delivers our emails, so it gets your email address and what the email says, such as your weekly recap.</li>
          <li>
            <b>Discord</b> gets your sale (item, photo, price, the name you picked, and your profit if you allow it) or your win card, only if
            you turn on sale posts or tap to post a win. People in that Discord server can see it.
          </li>
        </ul>
      </Section>

      {/* Google Play links to #delete-account as the app's account deletion page. */}
      <Section id="delete-account" title="Deleting your account and data">
        <p>To delete your whole account, in the FlipLedger app or at profit.emoneydeals.com:</p>
        <ol className="list-decimal pl-5">
          <li>Sign in and open <Link href="/settings/delete-account" className="font-semibold underline">Settings → Delete account</Link>.</li>
          <li>Type DELETE and tap “Delete my account”.</li>
        </ol>
        <p>
          That permanently deletes your login, items, photos, sales, expenses, settings and eBay connection right away. Copies in our
          hosting providers&apos; backups and logs are removed on their normal schedule. It doesn&apos;t cancel a Whop membership or end
          listings you have on other sites.
        </p>
        <p>
          If you can&apos;t sign in, email <a href="mailto:support@emoneydeals.com" className="font-semibold underline">support@emoneydeals.com</a> from
          the address on your account and we&apos;ll delete it for you.
        </p>
        <p>
          You can also delete single items, photos and expenses at any time, and disconnect eBay in Settings, which deletes its tokens.
          Removing the Chrome extension deletes everything it saved in your browser.
        </p>
      </Section>
    </main>
  )
}

function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="flex flex-col gap-2">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  )
}
