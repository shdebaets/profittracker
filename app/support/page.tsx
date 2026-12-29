import type { Metadata } from "next"
import { Mail } from "lucide-react"
import Link from "next/link"
import { Logo, Wordmark } from "@/components/logo"

export const metadata: Metadata = { title: "Support · FlipLedger" }

// Public (see PUBLIC_PATHS in proxy.ts): the App Store and Google Play listings link here.
// It also opens inside the phone app, so nothing here may say how to buy or manage a membership.
export default function SupportPage() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-10 text-sm leading-relaxed">
      <Link href="/" className="flex items-center gap-2 self-start">
        <Logo size={32} /> <Wordmark height={22} />
      </Link>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold tracking-tight">Support</h1>
        <p className="text-muted-foreground">Something not working, or a question about FlipLedger? Email us and a person will help.</p>
      </div>

      <section className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
        <a
          href="mailto:support@emoneydeals.com?subject=FlipLedger%20support"
          className="flex h-12 items-center justify-center gap-2 rounded-xl bg-ink px-4 font-bold text-white"
        >
          <Mail className="size-4" /> support@emoneydeals.com
        </a>
        <div>
          <p>To help us fix it faster, include:</p>
          <ul className="list-disc pl-5">
            <li>The email on your FlipLedger account.</li>
            <li>What you tapped and what happened. A screenshot helps.</li>
            <li>Your phone or computer, and whether you use the app or the website.</li>
          </ul>
          <p className="mt-2">Never send us your passwords.</p>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">Common questions</h2>
        <dl className="flex flex-col gap-4">
          <Faq q="I can't sign in">
            Tap <b>Sign in with Whop</b> and use the Whop account you joined with. If Whop asks you to verify your email, do that first, then
            try again.
          </Faq>
          <Faq q="I signed in and my account is empty">
            You may have used a different Whop account than before. Sign out and use the other one. If that doesn&apos;t help, email us both
            addresses.
          </Faq>
          <Faq q="My eBay sales aren't showing">
            Open <b>Settings → Marketplaces</b> and tap <b>Sync sales now</b>. If it says your eBay connection expired, tap{" "}
            <b>Reconnect eBay</b>.
          </Faq>
          <Faq q="GPS mileage isn't counting">
            Allow location for FlipLedger in your phone&apos;s settings, and keep FlipLedger open on screen while you drive. You can also type
            a trip in yourself on the Expenses page.
          </Faq>
          <Faq q="The camera won't open">
            Allow the camera for FlipLedger in your phone&apos;s settings, then open the scanner again. You can also type the barcode number.
          </Faq>
          <Faq q="How do I get a copy of my records?">
            Tap <b>CSV</b> on the Inventory page for your items and sales, or <b>PDF report</b> on the Taxes page for a tax summary.
          </Faq>
          <Faq q="How do I delete my account?">
            Open <b>Settings → Delete account</b>. <Link href="/privacy#delete-account" className="underline">What gets deleted</Link>
          </Faq>
        </dl>
      </section>

      <p className="text-muted-foreground">
        <Link href="/privacy" className="underline">Privacy policy</Link> · <Link href="/extension" className="underline">Chrome extension guide</Link>
      </p>
    </main>
  )
}

function Faq({ q, children }: { q: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="font-semibold">{q}</dt>
      <dd className="text-muted-foreground">{children}</dd>
    </div>
  )
}
