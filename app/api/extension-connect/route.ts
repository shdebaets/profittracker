// The helper window for extension builds that only run on the old vercel.app address
// (lib/extension-helper.ts has the why). It only passes messages between the extension's script on
// this page and the FlipLedger page that opened it, and only for FlipLedger's own address.
// It holds no session or data. Delete it once nobody runs 0.6.1 any more.
const APP_ORIGIN = `https://${process.env.CANONICAL_HOST?.trim() || "profit.emoneydeals.com"}`

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>FlipLedger extension</title>
<style>
  body { margin: 0; padding: 28px 24px; font: 15px/1.5 system-ui, sans-serif; color: #14161a; background: #fff; }
  h1 { margin: 0 0 8px; font-size: 20px; }
  p { margin: 0 0 8px; color: #555b66; }
  a { color: inherit; font-weight: 600; }
</style>
</head>
<body>
<h1 id="title">Connecting…</h1>
<p id="text">Looking for the FlipLedger extension.</p>
<script>
(function () {
  var APP = ${JSON.stringify(APP_ORIGIN)}
  var FROM_APP = ["LIST", "DELIST", "IMPORT", "CHECK_SALES"]
  var app = window.opener
  var ready = null
  function show(title, text) {
    document.getElementById("title").textContent = title
    document.getElementById("text").textContent = text
  }
  if (!app) {
    show("Open FlipLedger first", "This window only works when FlipLedger opens it.")
    var link = document.createElement("a")
    link.href = APP
    link.textContent = "Go to FlipLedger"
    document.body.appendChild(link)
    return
  }
  window.addEventListener("message", function (e) {
    var msg = e.data
    if (!msg) return
    // From the extension's script on this page.
    if (e.source === window && e.origin === location.origin && msg.source === "flipledger-ext") {
      if (msg.type === "READY") {
        ready = msg
        show("Connected", "Keep this small window open while you list. Go back to FlipLedger and click Auto-fill.")
      }
      app.postMessage(msg, APP)
      return
    }
    // From FlipLedger.
    if (e.source === app && e.origin === APP && msg.source === "flipledger-app" && FROM_APP.indexOf(msg.type) !== -1) {
      window.postMessage(msg, location.origin)
    }
  })
  function ping() { window.postMessage({ source: "flipledger-app", type: "PING" }, location.origin) }
  ping()
  // Keep saying hello, so FlipLedger finds this window again after it reloads.
  setInterval(function () {
    if (app.closed) return window.close()
    if (ready) app.postMessage(ready, APP)
    else ping()
  }, 1000)
})()
</script>
</body>
</html>
`

export function GET() {
  return new Response(page, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    },
  })
}
