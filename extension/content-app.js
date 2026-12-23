// Runs on the FlipLedger web app. Bridges window.postMessage (the page) and the
// extension's background worker. Only messages from this same page are accepted.
;(function () {
  const { APP_SOURCE, EXT_SOURCE, VERSION, MARKETPLACES } = globalThis.FL

  // After Chrome updates the extension, this copy stays on open pages but can't reach the new
  // background worker. Say so, so the app asks for a reload instead of looking connected.
  const orphaned = () => !chrome.runtime?.id

  const announce = () => {
    if (orphaned()) {
      document.documentElement.removeAttribute("data-flipledger-ext")
      window.postMessage({ source: EXT_SOURCE, type: "STALE" }, location.origin)
      return
    }
    document.documentElement.setAttribute("data-flipledger-ext", VERSION)
    window.postMessage({ source: EXT_SOURCE, type: "READY", version: VERSION, marketplaces: MARKETPLACES }, location.origin)
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return
    const msg = event.data
    if (!msg || msg.source !== APP_SOURCE) return
    if (msg.type === "PING") return announce()
    if (msg.type === "CHECK_SALES") {
      if (orphaned()) return window.postMessage({ source: EXT_SOURCE, type: "SALES", jobId: msg.jobId, results: null }, location.origin)
      const reply = (results) => window.postMessage({ source: EXT_SOURCE, type: "SALES", jobId: msg.jobId, results }, location.origin)
      chrome.runtime
        .sendMessage({ from: "app", type: "CHECK_SALES", listings: msg.listings })
        .then((res) => reply(res?.ok ? res.results : null))
        .catch(() => reply(null))
      return
    }
    if (!["LIST", "DELIST", "EDIT", "OFFER", "IMPORT", "IMPORT_SALES", "COMPS", "STOP", "SHOW_TAB"].includes(msg.type)) return
    const fail = (error) =>
      window.postMessage({ source: EXT_SOURCE, type: "ERROR", jobId: msg.jobId, marketplace: msg.marketplace, error }, location.origin)
    if (orphaned()) {
      announce()
      return fail("The FlipLedger extension was updated. Reload this page, then try again.")
    }
    chrome.runtime
      .sendMessage({ from: "app", ...msg })
      .then((res) => res?.ok || fail(res?.error || "The extension couldn't start this job"))
      .catch((e) => fail(String(e?.message ?? e)))
  })

  // Results coming back from a marketplace tab (LISTED / DELISTED / EDITED / IMPORTED / SOLD_ITEMS / PROGRESS / ERROR).
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.to !== "app") return
    const rest = { ...msg }
    delete rest.to
    window.postMessage({ source: EXT_SOURCE, ...rest }, location.origin)
  })

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", announce)
  else announce()
})()
