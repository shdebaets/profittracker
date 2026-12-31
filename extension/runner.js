// Runs on each supported marketplace, driven by that site's config (globalThis.FL_SITE,
// from site-*.js). For a FlipLedger job in this tab it:
//  - list:   fills the create-listing form, then stops so the seller checks it and
//            publishes (or, if the seller turned on auto-publish, publishes after a
//            countdown when everything got filled); reports the listing back to FlipLedger.
//  - edit:   opens the listing's edit form and fills in what changed in FlipLedger; the seller saves.
//  - offer:  opens the offer-to-likers form and fills the Smart Offers price; the seller sends it.
//  - delist: highlights the button that takes the listing down and reports back once
//            it's gone (or the seller clicks Done).
// It only publishes or deletes by itself when the seller turned that on in FlipLedger.
;(function () {
  const FL = globalThis.FL
  const D = globalThis.FLDOM
  const site = globalThis.FL_SITE
  if (!site || window.__flipledgerRunner) return
  window.__flipledgerRunner = true

  const send = (msg) => chrome.runtime.sendMessage(msg)
  // Set only inside the FlipLedger phone app's window (lib/crosslist/app-lister-bundle.ts): { createUrl }.
  const app = globalThis.FL_APP
  // 0.14.0: live status for the desktop lister (it may be watching from another tab).
  const progress = (state, extra = {}) => send({ type: "PROGRESS", state, ...extra }).catch(() => {})

  // "Stop" on the desktop lister: never auto-publish this listing; leave the filled form for the seller.
  let stopRequested = false
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.to === "runner" && msg.type === "STOP") stopRequested = true
  })

  // ---------- list ----------

  let busy = false
  async function fillListing(job, photos) {
    if (busy) return
    busy = true
    try {
      D.panel({ title: "Filling your listing…", lines: ["Hang on a few seconds."] })
      progress("filling")
      await D.waitFor(site.ready, 20000)
      const { done, todo } = await site.fill(job.listing, photos)
      await send({ type: "UPDATE", patch: { state: "filled" } })
      if (job.autoPublish && !todo.length && !stopRequested) return await autoPublish(job, done)
      showFilled(job, done, todo, stopRequested ? "Stopped from FlipLedger: check it, then publish it yourself." : undefined)
    } catch (e) {
      progress("needs_you", { note: `Couldn't fill everything (${String(e?.message ?? e)}). Finish it by hand.` })
      D.panel({
        title: "Couldn't fill everything",
        lines: [String(e?.message ?? e), "You can still finish the listing by hand."],
        buttons: [{ label: "I published it", primary: true, onClick: () => finishListing(job) }, { label: "Cancel", onClick: () => cancel(String(e)) }],
      })
    } finally {
      busy = false
    }
  }

  function showFilled(job, done, todo, note) {
    const left = [...todo, ...site.yourTurn]
    progress("needs_you", { note: [note, left.length ? `Your turn: ${left.join(", ")}.` : `Filled. Check it, then ${site.publishHint}.`].filter(Boolean).join(" ") })
    D.panel({
      title: "Ready for you",
      lines: [
        `Filled: ${done.join(", ") || "nothing"}.`,
        ...(site.yourTurn.length + todo.length ? [`Your turn: ${[...todo, ...site.yourTurn].join(", ")}.`] : []),
        `Check everything${done.some((d) => d.startsWith("Category")) ? ", especially the category FlipLedger guessed" : ""}, then ${site.publishHint}. FlipLedger records it automatically.`,
        ...(note ? [note] : []),
      ],
      buttons: [
        { label: "I published it", primary: true, onClick: () => finishListing(job) },
        { label: "Cancel", onClick: () => cancel(`You cancelled the ${site.name} listing`) },
      ],
    })
  }

  // ---------- auto-publish (only when the seller turned it on in FlipLedger) ----------
  // Counts down so the seller can stop it, then clicks through the site's publish steps
  // (e.g. Next, then Publish). Gives the listing back to the seller if a button is
  // missing or still disabled, which means the site wants something we didn't fill.

  const disabled = (b) => b.disabled || b.getAttribute("aria-disabled") === "true"

  async function autoPublish(job, done) {
    let stopped = false
    for (let s = 5; s > 0 && !stopped && !stopRequested; s--) {
      progress("countdown", { seconds: s })
      D.panel({
        title: `Publishing in ${s}…`,
        lines: [`Filled: ${done.join(", ")}.`, "Stop to check it yourself first."],
        buttons: [{ label: "Stop", primary: true, onClick: () => (stopped = true) }],
      })
      await D.sleep(1000)
    }
    if (stopped || stopRequested) return showFilled(job, done, [], stopRequested ? "Stopped from FlipLedger: check it, then publish it yourself." : undefined)
    progress("publishing")
    const { steps } = site.publish
    const final = steps.at(-1)
    for (let click = 0; click < steps.length + 1; click++) {
      const btn = await D.waitFor(() => D.findButton(final) || steps.slice(0, -1).map(D.findButton).find(Boolean), 10000)
      if (!btn || disabled(btn)) {
        return showFilled(job, done, [], `Didn't publish by itself: ${btn ? `the site's "${btn.innerText.trim()}" button isn't ready, so it wants something filled in` : "couldn't find the Publish button"}.`)
      }
      const isFinal = final.test((btn.getAttribute("aria-label") || btn.innerText || "").trim())
      btn.click()
      if (isFinal) {
        // Routing records it once the site shows the new listing. Still on the form
        // means the site turned it down (usually a required field we didn't fill).
        D.panel({ title: "Publishing…", lines: ["Waiting for the site to post it."] })
        if (await D.waitFor(() => !site.isCreatePage(location.pathname), 15000)) return
        return showFilled(job, done, [], "Didn't publish by itself: the site kept the form open, so check it for anything marked required.")
      }
      await D.sleep(1500)
    }
    showFilled(job, done, [], "Didn't publish by itself: the publish steps didn't finish.")
  }

  // Row 307 (Dec 2026): only the new listing's own link proves it posted. Reaching "Your listings",
  // or the seller clicking "I published it", isn't enough: Facebook listings that never went up
  // were showing as listed. With no link, nothing is recorded and the seller is told what to do.
  let finishing = false
  async function finishListing(job) {
    if (finishing) return
    finishing = true
    try {
      D.panel({ title: "Recording it…", lines: [`Looking for your new listing on ${site.name}.`] })
      const here = location.href.match(site.itemPattern)
      const url = here
        ? location.href.slice(0, here.index + here[0].length)
        : await D.waitFor(() => FL.findListingHref(document.querySelectorAll("a[href]"), job.title, site.itemPattern, site.origin), 15000)
      if (!url) return notFound(job)
      await send({ type: "DONE", url })
      if (app) return D.panel({ title: "Done", lines: ["Taking you back to FlipLedger."] })
      D.panel({ title: "Done", lines: ["Saved in FlipLedger. You can close this tab."], buttons: [{ label: "Close", onClick: D.closePanel }] })
    } finally {
      finishing = false
    }
  }

  function notFound(job) {
    const listings = site.manage || `${site.origin}/`
    progress("needs_you", { note: `Couldn't find the new listing on ${site.name}. If you published it, open it and press "Look again" on its page.` })
    D.panel({
      title: `Couldn't find it on ${site.name}`,
      lines: [
        `FlipLedger didn't mark "${job.title}" as listed, because it couldn't find the new listing.`,
        `If you clicked ${site.name}'s Publish, open your ${site.name} listings, click the new one and press "Look again" on its page. ${site.name} sometimes reviews a listing first.`,
        "If it isn't there, it didn't post: go back and publish it.",
      ],
      buttons: [
        { label: "Look again", primary: true, onClick: () => finishListing(job) },
        { label: `My ${site.name} listings`, onClick: () => location.assign(listings) },
        { label: "Cancel", onClick: () => cancel(`Not marked listed on ${site.name}: couldn't find the listing`) },
      ],
    })
  }

  /**
   * Phone app only: signing in can land on the site's home page, and publishing can load a page we don't
   * know. There are no tabs to go back to, so offer the way on. Quiet while the seller signs in.
   */
  function offTrack(job) {
    if (/log-?in|sign-?(in|up)|register|verif|password|auth|challenge/i.test(location.pathname)) return
    const toForm = () => location.assign(app.createUrl)
    if (job.state !== "filled") {
      return D.panel({
        title: `List on ${site.name}`,
        lines: [`Signed in? Open the listing form and FlipLedger fills it in.`],
        buttons: [{ label: "Open the form", primary: true, onClick: toForm }],
      })
    }
    D.panel({
      title: "Did you publish it?",
      lines: [`FlipLedger saves "${job.title}" once it finds the new listing.`],
      buttons: [{ label: "I published it", primary: true, onClick: () => finishListing(job) }, { label: "Back to the form", onClick: toForm }],
    })
  }

  async function cancel(reason) {
    await send({ type: "CANCEL", reason })
    D.closePanel()
  }

  // ---------- delist ----------

  let delistWatch = null
  async function guideDelist(job) {
    // Point at the first step that's on this page (e.g. "Edit", then "Delete" on the edit page).
    const btn = await D.waitFor(() => site.delist.buttons.map(D.findButton).find(Boolean), 8000)
    if (btn) {
      btn.style.outline = "3px solid #f59e0b"
      btn.style.outlineOffset = "2px"
      btn.scrollIntoView({ block: "center" })
    }
    D.panel({
      title: "Sold elsewhere",
      lines: [`"${job.title}" sold on another marketplace.`, btn ? site.delist.hint : `Open the listing, then ${site.delist.fallback}.`],
      buttons: [
        { label: "Done", primary: true, onClick: () => finishDelist() },
        { label: "Cancel", onClick: () => cancel("Delisting cancelled") },
      ],
    })
    clearInterval(delistWatch)
    delistWatch = setInterval(() => {
      if (site.delist.isGone()) finishDelist()
    }, 1500)
  }
  async function finishDelist() {
    clearInterval(delistWatch)
    await send({ type: "DONE" })
    D.panel({ title: "Done", lines: ["Marked as ended in FlipLedger."], buttons: [{ label: "Close", onClick: D.closePanel }] })
  }

  // ---------- auto-delist (only when the seller turned it on in FlipLedger) ----------
  // Runs in a background tab. It only clicks on a page carrying this listing's ID. If anything
  // looks wrong it stops and reports, and the listing stays on the seller's delist list.

  let autoBusy = false
  const autoFail = (reason) => send({ type: "CANCEL", reason: `${site.name}: couldn't delist automatically (${reason}). It's still on your delist list.` })

  async function autoDelist(job) {
    if (autoBusy) return
    autoBusy = true
    const own = FL.listingId(site.id, job.url)
    const onOwnPage = () => !!own && location.pathname.includes(own)
    if (job.state === "deleting") {
      // The delete reloaded the page. Back on some other page means the listing is gone.
      if (!onOwnPage() || site.delist.isGone()) return send({ type: "DONE" })
      return autoFail("the listing is still up")
    }
    if (!onOwnPage()) return autoFail("it opened a different page")
    if (site.delist.isGone()) return send({ type: "DONE" })

    const { open, final, confirm } = site.delist.auto
    const btn = await D.waitFor(() => D.findButton(final) || (open && D.findButton(open)), 10000)
    if (!btn) return autoFail("the button wasn't there")
    if (!final.test((btn.getAttribute("aria-label") || btn.innerText || "").trim())) {
      // A step on the way (e.g. Edit). Routing carries on when the new page shows.
      const from = location.pathname
      btn.click()
      autoBusy = false
      await D.sleep(15000)
      if (location.pathname === from) autoFail("the next page didn't open")
      return
    }

    await send({ type: "UPDATE", patch: { state: "deleting" } })
    btn.click()
    const inDialog = () =>
      [...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[class*="modal"]')]
        .flatMap((d) => [...d.querySelectorAll('button,[role="button"]')])
        .find((b) => D.visible(b) && confirm.test((b.getAttribute("aria-label") || b.innerText || "").trim()))
    const yes = await D.waitFor(inDialog, 4000)
    if (yes) yes.click()
    const gone = await D.waitFor(() => !onOwnPage() || site.delist.isGone(), 15000, 500)
    return gone ? send({ type: "DONE" }) : autoFail("the listing is still up")
  }

  // ---------- import (the seller's listings page) ----------
  // Collects the links to the seller's own listings; the background worker then reads
  // each listing's public page. Scrolls (or clicks "Load more") until no more show up.
  // The tab has to stay in front: background tabs don't render, so the list stops growing.

  let importing = false
  async function collectListings(job) {
    const sold = job.kind === "sales"
    const pattern = sold ? (site.soldPattern ?? site.itemPattern) : site.itemPattern
    if (importing) return
    importing = true
    if (/\/(login|signin|signup)/i.test(location.pathname)) {
      return send({ type: "CANCEL", reason: `Log in to ${site.name} in this Chrome window, then import again.` })
    }
    D.panel({
      title: sold ? "Reading your sales…" : "Importing your listings…",
      lines: [`Leave this tab open while it scrolls through your ${sold ? "sold items" : "listings"}.`, "It closes by itself and goes back to FlipLedger."],
    })
    const links = () => {
      const urls = new Set()
      for (const a of document.querySelectorAll("a[href]")) {
        const m = a.href.match(pattern)
        if (m) urls.add(a.href.slice(0, m.index + m[0].length))
      }
      return urls
    }
    // An empty sold list has no links at all, so don't wait as long.
    await D.waitFor(() => links().size, sold ? 8000 : 15000)
    let last = -1
    for (let round = 0; round < 40 && links().size !== last; round++) {
      last = links().size
      // Step back first: a page that's already at the bottom (restored scroll) wouldn't move or load.
      window.scrollTo(0, Math.max(0, document.body.scrollHeight - 2 * innerHeight))
      await D.sleep(150)
      window.scrollTo(0, document.body.scrollHeight)
      // Scroll events only fire on rendered frames; nudge pages that listen for them.
      window.dispatchEvent(new Event("scroll"))
      D.findButton(/^(load|show|see) more( items| listings)?$/i)?.click()
      await D.sleep(1500)
    }
    return send({ type: "DONE", urls: [...links()] })
  }

  // ---------- edit (edit once, update everywhere) ----------
  // Opens the listing's edit form, fills only what changed in FlipLedger, and leaves Save to the
  // seller. Updating in place keeps the listing's likes, watchers and search rank.

  let editing = false
  async function fillEdit(job) {
    if (editing || !site.edit) return
    editing = true
    try {
      const c = job.changes || {}
      const { fields } = site.edit
      await D.waitFor(() => D.findField(fields.title) || D.findField(fields.price), 20000)
      const done = []
      const todo = []
      const put = (labels, value, label) => {
        const box = labels && D.findField(labels)
        ;(box && D.setValue(box, value) ? done : todo).push(label)
      }
      if (c.title != null) put(fields.title, String(c.title).slice(0, 80), "Title")
      if (c.description != null) put(fields.description, String(c.description).slice(0, 1500), "Description")
      if (c.priceCents != null) put(fields.price, FL.wholeDollars(c.priceCents), "Price")
      // Quantity: only where the site's edit form has a quantity box (site.edit.fields.quantity).
      if (c.quantity != null) {
        const box = fields.quantity && D.findField(fields.quantity)
        ;(box && D.setValue(box, String(c.quantity)) ? done : todo).push(box ? "Quantity" : `Quantity (set it to ${c.quantity})`)
      }
      // Photos: the edit form's file box only adds photos, so FlipLedger's go in after the old ones
      // and the seller removes the ones that shouldn't stay.
      if (c.photoPaths?.length) {
        const { photos } = site.edit.photos ? ((await send({ type: "GET_JOB", withPhotos: true })) ?? {}) : {}
        const list = (photos ?? []).slice(0, site.photoLimit)
        if (list.length && (await D.setPhotos(list))) {
          done.push(`${list.length} photo${list.length === 1 ? "" : "s"} added`)
          todo.push("Photos (remove the old ones and put the cover photo first)")
        } else todo.push("Photos (match them to FlipLedger)")
      }
      await send({ type: "UPDATE", patch: { state: "filled" } })
      D.panel({
        title: "Changes filled in",
        lines: [
          `Updated: ${done.join(", ") || "nothing"}.`,
          ...(todo.length ? [`Your turn: ${todo.join(", ")}.`] : []),
          `Check it, then ${site.edit.saveHint}. FlipLedger marks this listing up to date.`,
        ],
        buttons: [
          { label: "I saved it", primary: true, onClick: () => finishEdit() },
          { label: "Cancel", onClick: () => cancel(`You cancelled the ${site.name} update`) },
        ],
      })
    } catch (e) {
      D.panel({
        title: "Couldn't fill the changes",
        lines: [String(e?.message ?? e), "You can still make them by hand."],
        buttons: [{ label: "I saved it", primary: true, onClick: () => finishEdit() }, { label: "Cancel", onClick: () => cancel(String(e)) }],
      })
    } finally {
      editing = false
    }
  }

  async function openEdit(job) {
    if (site.edit.isEditPage(location.pathname)) return fillEdit(job)
    // Clicking Edit only opens the form; nothing changes until the seller saves.
    const btn = await D.waitFor(() => D.findButton(site.edit.open), 10000)
    if (btn) return btn.click()
    D.panel({
      title: `Update this ${site.name} listing`,
      lines: ["Open the listing's edit page, and FlipLedger fills in the changes."],
      buttons: [{ label: "Cancel", onClick: () => cancel(`You cancelled the ${site.name} update`) }],
    })
  }

  async function finishEdit() {
    await send({ type: "DONE" })
    D.panel({ title: "Done", lines: ["FlipLedger has it as up to date. You can close this tab."], buttons: [{ label: "Close", onClick: D.closePanel }] })
  }

  // ---------- offer (Smart Offers on sites without an API) ----------
  // Opens the listing's offer-to-likers form and fills FlipLedger's price. The seller sends it:
  // these sites ban automated offers.

  let offering = false
  async function fillOffer(job) {
    if (offering || !site.offer) return
    offering = true
    try {
      let box = D.findField(site.offer.fields)
      if (!box) {
        const btn = await D.waitFor(() => D.findButton(site.offer.open), 10000)
        if (btn) btn.click() // opens the form; nothing is sent until the seller submits
        box = await D.waitFor(() => D.findField(site.offer.fields), 8000)
      }
      const filled = !!box && D.setValue(box, FL.wholeDollars(job.offerCents))
      D.panel({
        title: filled ? "Offer filled in" : "Send this offer",
        lines: [
          `Offer: $${FL.wholeDollars(job.offerCents)} for "${job.title}".`,
          filled ? `Check it, then ${site.offer.submitHint}.` : `Open the offer to likers form and enter $${FL.wholeDollars(job.offerCents)}, then ${site.offer.submitHint}.`,
        ],
        buttons: [
          { label: "I sent it", primary: true, onClick: () => finishOffer() },
          { label: "Cancel", onClick: () => cancel("You didn't send the offer") },
        ],
      })
    } finally {
      offering = false
    }
  }

  async function finishOffer() {
    await send({ type: "DONE" })
    D.panel({ title: "Logged", lines: ["FlipLedger saved the offer. You can close this tab."], buttons: [{ label: "Close", onClick: D.closePanel }] })
  }

  // ---------- routing (these sites are single-page apps, so watch the URL) ----------

  let lastPath = ""
  async function route() {
    if (location.pathname === lastPath) return
    lastPath = location.pathname
    const onCreate = site.isCreatePage(location.pathname)
    const { job, photos } = (await send({ type: "GET_JOB", withPhotos: onCreate })) ?? {}
    if (!job) return
    if (job.kind === "import" || job.kind === "sales") return collectListings(job)
    if (job.kind === "offer") return site.offer ? fillOffer(job) : cancel(`${site.name} offers aren't supported`)
    if (job.kind === "edit") {
      if (!site.edit) return cancel(`${site.name} updates aren't supported yet`)
      // Left the edit form after filling it: the site saved it (or the seller backed out on purpose).
      if (job.state === "filled" && !site.edit.isEditPage(location.pathname)) return finishEdit()
      return openEdit(job)
    }
    if (job.kind === "list") {
      if (onCreate) return fillListing(job, (photos ?? []).slice(0, site.photoLimit))
      // The site lands on the new listing (or your listings) after publishing.
      if (job.state === "filled" && site.isAfterPublish(location.pathname)) return finishListing(job)
      if (app) return offTrack(job)
    } else {
      return job.auto ? autoDelist(job) : guideDelist(job)
    }
  }

  route()
  setInterval(route, 1000)
})()
