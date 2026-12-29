import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { connection } from "next/server"
import { Logo } from "@/components/logo"
import { reviewEmail } from "@/lib/auth/review-login"
import { ReviewForm } from "./review-form"

export const metadata: Metadata = { title: "App reviewer sign-in · FlipLedger", robots: { index: false } }

// For Apple's and Google's app reviewers only (lib/auth/review-login.ts). Off unless REVIEW_LOGIN_EMAIL is set.
export default async function ReviewLoginPage() {
  await connection() // read the setting per request, not at build time
  if (!reviewEmail()) redirect("/login")
  return (
    <div className="dark min-h-dvh bg-background text-foreground">
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-6 py-12">
        <div className="flex flex-col items-center gap-3 text-center">
          <Logo size={56} />
          <h1 className="text-2xl font-bold text-white">App reviewer sign-in</h1>
          <p className="text-muted-foreground">Only for App Store and Google Play reviewers. Members sign in with Whop.</p>
        </div>
        <ReviewForm />
        <Link href="/login" className="self-center p-3 text-sm text-muted-foreground underline">Back to sign in with Whop</Link>
      </main>
    </div>
  )
}
