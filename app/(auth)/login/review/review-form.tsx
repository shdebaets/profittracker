"use client"

import { useActionState, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { signInReviewer, type ReviewState } from "./actions"

export function ReviewForm() {
  const [state, formAction, pending] = useActionState<ReviewState, FormData>(signInReviewer, {})
  const [email, setEmail] = useState("")
  return (
    <form action={formAction} className="flex flex-col gap-4 rounded-2xl border bg-card p-6 shadow-sm">
      {state.error && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">{state.error}</p>
      )}
      <div className="grid gap-2">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email" name="email" type="email" autoComplete="username" autoCapitalize="none" required
          className="h-12 rounded-xl" value={email} onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" required className="h-12 rounded-xl" />
      </div>
      <Button type="submit" disabled={pending} className="h-12 rounded-full text-base font-semibold">
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  )
}
