"use client"

import { createContext, useContext } from "react"
import type { FeeRates } from "@/lib/profit"

// The seller's own fee rates (Settings → eBay fee rate, row 332), from the (app) layout.
const FeeRatesContext = createContext<FeeRates>({})

export function FeeRatesProvider({ rates, children }: { rates: FeeRates; children: React.ReactNode }) {
  return <FeeRatesContext.Provider value={rates}>{children}</FeeRatesContext.Provider>
}

export const useFeeRates = () => useContext(FeeRatesContext)
