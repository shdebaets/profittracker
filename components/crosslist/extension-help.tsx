"use client"

import { Loader2, Plug, RotateCw } from "lucide-react"
import { useState, useSyncExternalStore } from "react"
import type { useExtension } from "@/lib/extension"
import { connectExtension, type ConnectResult } from "@/lib/extension-helper"
import { browserSupport, MIN_CHROME } from "@/lib/extension-status"
import { EXTENSION_STORE_URL } from "@/lib/marketplaces/registry"

const noSubscribe = () => () => {}
const readSupport = () => browserSupport(navigator.userAgent, navigator.maxTouchPoints)

const btn = "flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold disabled:opacity-60"

/**
 * What to do when the page can't reach the Chrome extension: one plain fix per cause, instead of
 * telling people who already have it to download it (tracker row 147). Nothing once it's connected,
 * except a reminder while the helper window has to stay open.
 */
export function ExtensionHelp({ ext }: { ext: ReturnType<typeof useExtension> }) {
  const support = useSyncExternalStore(noSubscribe, readSupport, () => null)
  const [result, setResult] = useState<ConnectResult | null>(null)
  const [busy, setBusy] = useState(false)

  async function connect() {
    setBusy(true)
    try {
      setResult(await connectExtension())
    } finally {
      setBusy(false)
    }
  }

  if (ext.info) {
    if (!ext.info.helper) return null
    return (
      <p className="text-xs text-muted-foreground">
        Connected through the small FlipLedger window. Keep it open while you list.
      </p>
    )
  }
  if (!support) return null

  if (support !== "ok") {
    const [title, text] = {
      phone: ["Auto-fill needs a computer", "The extension can't run on phones or tablets. Open FlipLedger in Chrome on a computer, or use the Copy buttons on an item's Cross-list page."],
      browser: ["Auto-fill needs Google Chrome", "This browser can't run the extension. Open FlipLedger in Chrome on this computer."],
      "old-chrome": ["Update Chrome to use auto-fill", `The extension needs Chrome ${MIN_CHROME} or newer. In Chrome's menu (⋮), open Help, then About Google Chrome.`],
    }[support]
    return <Box title={title}><p>{text}</p></Box>
  }

  if (ext.stale || result === "reload") {
    return (
      <Box title="Reload this page to use the extension">
        <p>The extension was added or updated after this page opened.</p>
        <button type="button" onClick={() => location.reload()} className={`${btn} bg-ink text-white`}>
          <RotateCw className="size-4" /> Reload page
        </button>
      </Box>
    )
  }

  const store = <a href={EXTENSION_STORE_URL} target="_blank" rel="noreferrer" className="font-semibold text-foreground underline">Add it to Chrome</a>
  return (
    <Box title={result === "missing" ? "Chrome didn't find the extension" : result === "blocked" ? "Chrome blocked the FlipLedger window" : "The extension isn't connected yet"}>
      {result === "missing" ? (
        <ul className="flex list-disc flex-col gap-1 pl-4">
          <li>Don&apos;t have it? {store}, then check again.</li>
          <li>Already have it? Type <b>chrome://extensions</b> in the address bar and make sure <b>FlipLedger Lister</b> is switched on. Under <b>Details</b>, site access should be on for all its sites.</li>
          <li>Use the same Chrome profile you added it in (your picture, top right).</li>
        </ul>
      ) : result === "blocked" ? (
        <p>Click the pop-up icon at the right of the address bar, choose <b>Always allow</b>, then check again.</p>
      ) : (
        <p>Already have it? Click Connect. A small window opens to link it. Don&apos;t have it? {store}.</p>
      )}
      <button type="button" disabled={busy} onClick={connect} className={`${btn} bg-ink text-white`}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Plug className="size-4" />}
        {busy ? "Looking for it…" : result ? "Check again" : "Connect extension"}
      </button>
    </Box>
  )
}

function Box({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div role="status" className="flex flex-col gap-2 rounded-2xl border border-brand/40 bg-brand/10 p-3 text-xs text-muted-foreground">
      <p className="text-sm font-semibold text-foreground">{title}</p>
      {children}
    </div>
  )
}
