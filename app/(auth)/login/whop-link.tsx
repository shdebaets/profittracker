"use client"

import { useState } from "react"
import { hasAuthWindow, newVerifier, openAuthWindow } from "@/lib/phone-app"
import { finishAppSignIn } from "./actions"

/** "Sign in with Whop". In the phone app it runs in the secure sign-in window and comes back here. */
export function WhopLink() {
  const [busy, setBusy] = useState(false)

  async function signInFromApp() {
    setBusy(true)
    let error = "whop"
    try {
      const { verifier, challenge } = await newVerifier()
      const back = await openAuthWindow(`${location.origin}/auth/whop/start?app=${challenge}`)
      if (!back || back.get("error") === "cancelled") return setBusy(false)
      const code = back.get("code")
      if (code && (await finishAppSignIn({ code, verifier })).ok) return location.replace("/")
      error = back.get("error") ?? error
    } catch (e) {
      console.error("[app sign-in]", e)
    }
    location.replace(`/login?error=${encodeURIComponent(error)}`)
  }

  return (
    // A plain link, not next/link: the route redirects off-site to Whop.
    <a
      href="/auth/whop/start"
      aria-disabled={busy}
      onClick={(e) => {
        if (!hasAuthWindow()) return
        e.preventDefault()
        if (!busy) void signInFromApp()
      }}
      className="flex h-12 items-center justify-center rounded-2xl bg-primary font-semibold text-primary-foreground shadow-sm aria-disabled:opacity-60"
    >
      {busy ? "Signing you in…" : "Sign in with Whop"}
    </a>
  )
}
