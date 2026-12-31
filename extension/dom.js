// Page helpers for the marketplace content scripts: find fields by what the
// seller sees (label, placeholder), fill React-controlled inputs, and show the
// FlipLedger panel. Hangs off globalThis.FLDOM.
;(function () {
  const FL = globalThis.FL

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

  async function waitFor(fn, timeout = 15000, every = 250) {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      const v = fn()
      if (v) return v
      await sleep(every)
    }
    return null
  }

  const visible = (el) => !!el && el.getClientRects().length > 0
  const FIELD = "input:not([type=file]):not([type=hidden]):not([type=radio]):not([type=checkbox]),textarea,select,[role=combobox],[contenteditable=true]"
  const text = (el) => FL.norm(el.innerText || el.textContent)

  /**
   * The input/textarea/select/combobox for a field the seller sees as one of `labels`
   * ("Title", "What are you selling?"). Checks aria-label, <label> text,
   * placeholder and data-testid, in that order.
   */
  function findField(labels) {
    const wants = [labels].flat().map(FL.norm).filter(Boolean)
    const fields = [...document.querySelectorAll(FIELD)].filter(visible)
    for (const want of wants) {
      const direct = fields.find((el) => FL.norm(el.getAttribute("aria-label")) === want)
      if (direct) return direct
      for (const lab of document.querySelectorAll("label")) {
        const t = text(lab)
        if (!(t === want || t.startsWith(want + " "))) continue
        const el =
          lab.querySelector(FIELD) ||
          (lab.htmlFor && document.getElementById(lab.htmlFor)) ||
          (lab.getAttribute("role") === "combobox" ? lab : null)
        if (el && visible(el)) return el
      }
      const byHint = fields.find((el) => {
        const ph = FL.norm(el.getAttribute("placeholder"))
        return (ph && (ph === want || ph.startsWith(want + " "))) || FL.norm(el.getAttribute("data-testid")) === want
      })
      if (byHint) return byHint
    }
    return null
  }

  /** Set a React-controlled field so React sees the change. */
  function setValue(el, value) {
    el.focus()
    if (el.isContentEditable) {
      document.execCommand("selectAll", false)
      document.execCommand("insertText", false, value)
    } else {
      const proto =
        el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value)
      el.dispatchEvent(new Event("input", { bubbles: true }))
      el.dispatchEvent(new Event("change", { bubbles: true }))
    }
    el.blur()
    return FL.norm(el.value ?? el.textContent).length > 0 || value === ""
  }

  /** Decoded by hand: fetching a data: link is refused by pages whose content policy does not allow it. */
  function dataUrlToFile(dataUrl, i) {
    const comma = dataUrl.indexOf(",")
    const type = /^data:([^;,]+)/.exec(dataUrl)?.[1] || "image/jpeg"
    const bytes = Uint8Array.from(atob(dataUrl.slice(comma + 1)), (c) => c.charCodeAt(0))
    return new File([bytes], `photo-${i + 1}.jpg`, { type })
  }

  async function setPhotos(dataUrls) {
    if (!dataUrls.length) return false
    const input = await waitFor(() => document.querySelector('input[type="file"][accept*="image"],input[type="file"]'), 20000)
    if (!input) return false
    const dt = new DataTransfer()
    const files = input.multiple === false ? dataUrls.slice(0, 1) : dataUrls
    for (const [i, u] of files.entries()) dt.items.add(dataUrlToFile(u, i))
    input.files = dt.files
    input.dispatchEvent(new Event("change", { bubbles: true }))
    return true
  }

  const OPTION = '[role="option"],[role="menuitemradio"],[role="menuitem"],[role="listbox"] li,ul[class*="dropdown"] li'

  /** Option text matches `want`: starts with it, or (exact) equals it, so size "10" skips "10.5". */
  const matches = (t, want, exact) => (exact ? t === FL.norm(want) : t.startsWith(FL.norm(want)))
  const findOption = (want, exact) => [...document.querySelectorAll(OPTION)].find((o) => visible(o) && matches(text(o), want, exact))
  const closeMenu = () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))

  /** Click the dropdown labelled `labels` open. Returns the box, or null. */
  async function openMenu(labels) {
    const box = findField(labels)
    if (!box || box instanceof HTMLSelectElement) return box
    box.click()
    // Some menus open from their wrapping label (Facebook) rather than the box itself.
    const lab = box.closest("label")
    if (lab && lab !== box && !(await waitFor(() => [...document.querySelectorAll(OPTION)].some(visible), 600))) lab.click()
    return box
  }

  /** Pick the first of `options` that exists in the dropdown labelled `labels`. Returns the text picked, or null. */
  async function chooseOption(labels, options, { exact = false } = {}) {
    const wants = [options].flat().filter(Boolean)
    if (!wants.length) return null
    const box = await openMenu(labels)
    if (!box) return null
    if (box instanceof HTMLSelectElement) {
      for (const want of wants) {
        const opt = [...box.options].find((o) => matches(FL.norm(o.text), want, exact))
        if (opt && setValue(box, opt.value)) return want
      }
      return null
    }
    for (const want of wants) {
      const opt = await waitFor(() => findOption(want, exact), 2500)
      if (opt) {
        opt.click()
        return want
      }
    }
    closeMenu()
    return null
  }

  /**
   * Walk a nested category menu: open the dropdown labelled `labels`, then click one
   * option per level (each level lists acceptable texts, best first). Returns the
   * texts picked, which can be fewer than the levels if the menu ran out of matches.
   */
  async function choosePath(labels, levels) {
    if (!levels?.length) return []
    const box = await openMenu(labels)
    if (!box) return []
    const picked = []
    for (const wants of levels) {
      let hit = null
      const opt = await waitFor(() => {
        for (const want of wants) {
          const o = findOption(want)
          if (o) return (hit = want), o
        }
        return null
      }, 2500)
      if (!opt) break
      opt.click()
      picked.push(hit)
      await sleep(300)
    }
    // A menu still showing options wants more levels than we know; leave it for the seller.
    if (picked.length < levels.length) closeMenu()
    return picked
  }

  /** Type into a search-as-you-type box (e.g. Brand) and pick the suggestion that is `value`. */
  async function typeAndPick(labels, value) {
    const box = findField(labels)
    if (!box || !value) return null
    if (!(box instanceof HTMLInputElement)) return setValue(box, value) ? value : null
    box.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(box, value)
    box.dispatchEvent(new Event("input", { bubbles: true }))
    const opt = (await waitFor(() => findOption(value, true), 3000)) || findOption(value)
    if (!opt) return null
    const picked = (opt.innerText || opt.textContent).trim()
    opt.click()
    return picked
  }

  /**
   * Pick FlipLedger's guess at `listing`'s category in the menu labelled `labels`, then
   * its size (exact match) if the category brought up a Size field. Fills `done`/`todo`.
   */
  async function pickCategory(marketplace, labels, listing, done, todo) {
    // The AI's path first (when FlipLedger sent one); if its first level isn't on the menu, the title guess.
    let path = null
    let picked = []
    for (const p of FL.categoryPaths(marketplace, listing)) {
      path = p
      picked = await choosePath(labels, p)
      if (picked.length) break
    }
    if (picked.length) done.push(`Category (${picked.join(" › ")})`)
    if (!path || picked.length < path.length) todo.push(picked.length ? "finish Category" : "pick a Category")
    if (picked.length && listing.size) {
      await sleep(500)
      const size = findField("Size") && (await chooseOption("Size", [listing.size], { exact: true }))
      if (size) done.push(`Size (${size})`)
      else if (findField("Size")) todo.push("Size")
    }
    return picked.length > 0
  }

  /** Click the first of `options` shown as a radio or toggle button (e.g. Mercari's condition). */
  function chooseRadio(options) {
    const candidates = [...document.querySelectorAll('[role="radio"],input[type="radio"],label,button')].filter(visible)
    for (const option of [options].flat().filter(Boolean)) {
      const want = FL.norm(option)
      const hit = candidates.find((el) => {
        const t = el.matches("input") ? FL.norm(el.value || el.labels?.[0]?.textContent) : text(el)
        return t === want || t.startsWith(want + " ")
      })
      if (hit) {
        hit.click()
        return option
      }
    }
    return null
  }

  /** A visible button or link whose text or aria-label matches `re`. */
  function findButton(re) {
    return [...document.querySelectorAll('[role="button"],button,a,[aria-label]')].find(
      (el) => visible(el) && re.test((el.getAttribute("aria-label") || el.innerText || "").trim()),
    )
  }

  // ---------- floating FlipLedger panel (shadow DOM, so the site's CSS can't touch it) ----------

  // Built with DOM calls, not innerHTML: pages that enforce Trusted Types refuse innerHTML, and in the
  // phone app this code runs under the page's own rules (extension content scripts don't).
  const PANEL_CSS = `
    .box{font:14px/1.4 -apple-system,system-ui,sans-serif;background:#1c1917;color:#fafaf9;border-radius:16px;
      padding:14px 16px;width:300px;box-shadow:0 10px 30px rgba(0,0,0,.35)}
    .head{display:flex;align-items:center;gap:8px;margin-bottom:6px}
    .t{flex:1;font-weight:700;color:#f59e0b} ul{margin:0;padding-left:18px} li{margin:2px 0}
    .row{display:flex;gap:8px;margin-top:10px}
    button{flex:1;border:0;border-radius:10px;padding:8px 10px;font:inherit;font-weight:700;cursor:pointer}
    .p{background:#16a34a;color:#fff} .s{background:#44403c;color:#fafaf9}
    .min{display:none;flex:none;background:none;color:#d6d3d1;padding:4px 0 4px 12px;min-height:32px}
    @media (max-width:640px){
      .box{width:auto;padding:10px 14px} ul{max-height:26vh;overflow-y:auto} .row button{min-height:44px}
      .min{display:block} .box.small ul,.box.small .row{display:none} .box.small .head{margin-bottom:0}
    }`
  const node = (tag, className, textContent) => {
    const el = document.createElement(tag)
    if (className) el.className = className
    if (textContent != null) el.textContent = textContent
    return el
  }

  let panelRoot = null
  function panel({ title, lines = [], buttons = [] }) {
    if (!panelRoot) {
      const host = document.createElement("div")
      // On a phone it spans the bottom of the screen; "Hide" shrinks it to its title so the form shows.
      const phone = window.matchMedia("(max-width:640px)").matches
      host.style.cssText = `position:fixed;right:${phone ? "8px;left:8px" : "16px"};bottom:${phone ? "calc(8px + env(safe-area-inset-bottom))" : "16px"};z-index:2147483647`
      panelRoot = host.attachShadow({ mode: "open" })
      document.documentElement.appendChild(host)
    }
    const box = node("div", "box")
    const head = node("div", "head")
    const min = node("button", "min", "Hide")
    min.onclick = () => (min.textContent = box.classList.toggle("small") ? "Show" : "Hide")
    head.append(node("div", "t", `FlipLedger · ${title}`), min)
    const ul = node("ul")
    ul.append(...lines.map((l) => node("li", "", l)))
    const row = node("div", "row")
    for (const b of buttons) {
      const el = node("button", b.primary ? "p" : "s", b.label)
      el.onclick = b.onClick
      row.append(el)
    }
    box.append(head, ul, row)
    panelRoot.replaceChildren(node("style", "", PANEL_CSS), box)
  }
  function closePanel() {
    panelRoot?.host.remove()
    panelRoot = null
  }

  globalThis.FLDOM = { sleep, waitFor, visible, findField, setValue, setPhotos, chooseOption, choosePath, typeAndPick, pickCategory, chooseRadio, findButton, panel, closePanel }
})()
