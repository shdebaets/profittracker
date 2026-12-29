import Link from "next/link"
import { Logo, Wordmark } from "@/components/logo"
import { reviewEmail } from "@/lib/auth/review-login"
import { whopConfig } from "@/lib/whop/config"
import { LoginForm } from "./login-form"
import { WhopLink } from "./whop-link"

const ERRORS: Record<string, string> = {
  link: "That link has expired or was already used. Sign in below, or request a new link.",
  whop: "Signing in with Whop didn't work. Try again.",
  "whop-email": "Verify your email on Whop first, then sign in again.",
  "whop-linked": "This email's FlipLedger account is already linked to a different Whop account. Sign in with that Whop account.",
}

// Sign-in uses the design's dark landing look; the app itself stays light.
export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { error, deleted } = await searchParams
  const { clientId, emailLogin } = whopConfig()
  const message = typeof error === "string" ? ERRORS[error] : undefined
  return (
    <div className="dark relative min-h-dvh overflow-hidden bg-background text-foreground">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-64 left-1/2 h-[42rem] w-[68rem] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(245_152_42/0.24),transparent)]"
      />
      <main className="relative mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-8 px-6 py-12">
        <div className="flex flex-col items-center gap-4 text-center">
          <Logo size={64} />
          <Wordmark height={30} />
          <h1 className="text-[2.6rem] leading-[0.95] font-bold tracking-[-0.045em] text-white">
            Know every
            <br />
            <span className="bg-gradient-to-r from-[#f5982a] via-[#ffd08a] to-[#2bd67b] bg-clip-text text-transparent">
              dollar you flip.
            </span>
          </h1>
          <p className="text-muted-foreground">Profit, inventory, sales and write-offs in one app.</p>
        </div>
        {error === "browser" && (
          <p className="rounded-2xl border bg-card px-4 py-3 text-sm">
            Your email is confirmed, but the link opened in a different browser than the one you signed up in.
            Sign in below.
          </p>
        )}
        {deleted === "1" && (
          <p role="status" className="rounded-2xl border bg-card px-4 py-3 text-sm">
            Your FlipLedger account and its data are deleted. If you have a Whop membership that renews, cancel it on Whop.
          </p>
        )}
        {message && <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive">{message}</p>}
        {clientId && <WhopLink />}
        {emailLogin && <LoginForm />}
        {/* Reviewers have no address bar in the phone app, so it needs a link; the website doesn't show it. */}
        {reviewEmail() && (
          <Link href="/login/review" className="hidden self-center p-3 text-xs text-muted-foreground underline app:block">
            App reviewer sign-in
          </Link>
        )}
      </main>
    </div>
  )
}
