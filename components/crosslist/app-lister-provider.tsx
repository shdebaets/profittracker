"use client"

import { createContext, useContext, useSyncExternalStore } from "react"
import { inPhoneApp } from "@/lib/native-ebay"

// Whether this member may fill in Poshmark and Mercari inside the phone app (APP_LISTER_EMAILS),
// decided on the server by the (app) layout.
const AllowedContext = createContext(false)

export function AppListerProvider({ allowed, children }: { allowed: boolean; children: React.ReactNode }) {
  return <AllowedContext.Provider value={allowed}>{children}</AllowedContext.Provider>
}

const never = () => () => {}
/** True for an allowed member inside the phone app. False on the website, and on the first paint. */
export function useAppLister() {
  const inApp = useSyncExternalStore(never, inPhoneApp, () => false)
  return useContext(AllowedContext) && inApp
}
