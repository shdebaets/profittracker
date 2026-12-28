"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { recheckAccess, type RecheckState } from "./actions"

export function RecheckButton() {
  const [state, action, pending] = useActionState<RecheckState>(recheckAccess, {})
  return (
    <form action={action} className="flex flex-col gap-2">
      <Button type="submit" variant="outline" className="h-12 rounded-2xl" disabled={pending}>
        {pending ? (
          "Checking…"
        ) : (
          <>
            <span className="app:hidden">I already bought it</span>
            <span className="hidden app:inline">Check my membership again</span>
          </>
        )}
      </Button>
      {state.checked && !state.unlocked && !pending && (
        <p className="text-center text-sm text-muted-foreground">
          Whop doesn&apos;t show a FlipLedger membership on this account yet.
          <span className="app:hidden"> If you just paid, wait a minute and try again.</span>
        </p>
      )}
    </form>
  )
}
