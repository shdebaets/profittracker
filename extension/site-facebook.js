// Facebook Marketplace: what runner.js needs to know about facebook.com/marketplace.
;(function () {
  const FL = globalThis.FL
  const D = globalThis.FLDOM

  globalThis.FL_SITE = {
    id: "facebook",
    name: "Facebook",
    origin: "https://www.facebook.com",
    /** The seller's own listings, where a new listing can be found if Publish left the tab elsewhere. */
    manage: "https://www.facebook.com/marketplace/you/selling",
    photoLimit: 10,
    itemPattern: /\/marketplace\/item\/\d+/,
    isCreatePage: (path) => path.startsWith("/marketplace/create"),
    isAfterPublish: (path) => /^\/marketplace\/(you\/selling|item\/\d+)/.test(path),
    ready: () => D.findField("Title"),
    /** What the seller always does by hand (on top of whatever fill() couldn't do). */
    yourTurn: [],
    publishHint: "click Next and Publish",
    /** Buttons auto-publish clicks, in order; the last one posts the listing. */
    publish: { steps: [/^next$/i, /^publish$/i] },

    async fill(l, photos) {
      const done = []
      const todo = []
      const step = (ok, label) => (ok ? done : todo).push(label)
      if (await D.setPhotos(photos)) done.push(`${photos.length} photo${photos.length === 1 ? "" : "s"}`)
      else todo.push("Add photos")
      const title = D.findField("Title")
      step(!!title && D.setValue(title, FL.siteTitle("facebook", l).slice(0, 99)), "Title")
      const price = D.findField("Price")
      step(!!price && D.setValue(price, FL.wholeDollars(l.priceCents)), "Price")
      await D.pickCategory("facebook", "Category", l, done, todo)
      const cond = FL.facebookCondition(l.condition)
      step(!!cond && !!(await D.chooseOption("Condition", cond)), cond ? `Condition (${cond})` : "Condition")
      const desc = D.findField("Description")
      step(!!desc && D.setValue(desc, FL.listingText(l)), "Description")
      // Clothing categories add an optional Brand box.
      const brand = l.brand && D.findField("Brand")
      if (brand && D.setValue(brand, l.brand)) done.push("Brand")
      return { done, todo }
    },

    // Edit once, update everywhere: "Edit listing" on the item opens /marketplace/edit/?listing_id=…
    edit: {
      open: /^edit( listing)?$/i,
      isEditPage: (path) => path.startsWith("/marketplace/edit"),
      saveHint: 'click "Update"',
      // Quantity shows only when the listing is "in stock" (multi-quantity); best guess, untested.
      fields: { title: ["Title"], description: ["Description"], price: ["Price"], quantity: ["Quantity", "Number in stock"] },
      photos: true,
    },

    delist: {
      buttons: [/^mark as sold$/i],
      auto: { final: /^mark as sold$/i, confirm: /^(mark as sold|confirm|done)$/i },
      hint: 'Click "Mark as sold" (highlighted), or delete the listing.',
      fallback: "mark it as sold or delete it",
      isGone: () =>
        !!D.findButton(/^mark as (available|in stock)$/i) || /this listing is no longer available|listing deleted/i.test(document.body.innerText),
    },
  }
})()
