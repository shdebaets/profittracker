#!/usr/bin/env node
// Fills the app stores' reviewer account with made-up sales, stock, expenses and trips.
// Run it again any time to reset the account (dates are relative to today, so do it before each submission).
//
//   npm run review:data
//
// It asks for the project URL, the publishable key, and the reviewer's email and password, and signs
// in as that account. It never uses the service role key, so the database's own rules (RLS) keep it
// inside that one account. It DELETES everything in the account first, so it refuses any email
// without "review" in it. Create the account first: Supabase → Authentication → Add user (Auto confirm).
//
// For local testing the answers can come from SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, REVIEW_EMAIL
// and REVIEW_PASSWORD.
import { randomUUID } from "node:crypto"
import { createInterface } from "node:readline"
import { createClient } from "@supabase/supabase-js"
import { __iconData as backpack } from "lucide-react/dist/esm/icons/backpack.mjs"
import { __iconData as book } from "lucide-react/dist/esm/icons/book-open.mjs"
import { __iconData as camera } from "lucide-react/dist/esm/icons/camera.mjs"
import { __iconData as coffee } from "lucide-react/dist/esm/icons/coffee.mjs"
import { __iconData as shoes } from "lucide-react/dist/esm/icons/footprints.mjs"
import { __iconData as gamepad } from "lucide-react/dist/esm/icons/gamepad-2.mjs"
import { __iconData as guitar } from "lucide-react/dist/esm/icons/guitar.mjs"
import { __iconData as headphones } from "lucide-react/dist/esm/icons/headphones.mjs"
import { __iconData as lamp } from "lucide-react/dist/esm/icons/lamp-desk.mjs"
import { __iconData as shirt } from "lucide-react/dist/esm/icons/shirt.mjs"
import { __iconData as brick } from "lucide-react/dist/esm/icons/toy-brick.mjs"
import { __iconData as watch } from "lucide-react/dist/esm/icons/watch.mjs"
import sharp from "sharp"

const BUCKET = "item-photos"
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString()
const dayAhead = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

// Same rates as FEE_PRESETS in lib/profit.ts.
const SITES = {
  ebay: { platform: "ebay", sold_on: "ebay", fee_pct: 0.136, fee_fixed_cents: 40 },
  poshmark: { platform: "poshmark", sold_on: "poshmark", fee_pct: 0.2, fee_fixed_cents: 0 },
  mercari: { platform: "mercari_depop", sold_on: "mercari", fee_pct: 0.1, fee_fixed_cents: 0 },
  facebook: { platform: "facebook", sold_on: "facebook", fee_pct: 0.1, fee_fixed_cents: 0 },
  local: { platform: "cash", sold_on: null, fee_pct: 0, fee_fixed_cents: 0 },
}

// [title, icon, tile color, store, cost, days since bought, site, sale price, label, days since sold]
const SOLD = [
  ["35mm film camera with strap", camera, "#e8eef7", "Estate sale", 1800, 40, "ebay", 9500, 895, 0],
  ["Leather backpack, brown", backpack, "#f7eee3", "Goodwill", 1299, 33, "poshmark", 6800, 0, 2],
  ["Over-ear headphones, wireless", headphones, "#ece9f8", "Garage sale", 2000, 28, "mercari", 7400, 725, 4],
  ["Retro game controller bundle", gamepad, "#e6f5ec", "Flea market", 1500, 45, "ebay", 5600, 640, 9],
  ["Brass desk lamp", lamp, "#fbf3dc", "Estate sale", 1000, 52, "local", 5500, 0, 13],
  ["Automatic wristwatch, steel", watch, "#e8eef7", "Estate sale", 4500, 70, "ebay", 16500, 720, 21],
  ["Vintage denim jacket, size L", shirt, "#e3edf7", "Goodwill", 899, 64, "poshmark", 5200, 0, 34],
  ["Building brick set, sealed", brick, "#fde9e4", "Clearance aisle", 3200, 90, "facebook", 7900, 980, 48],
]

// [title, icon, tile color, store, unit cost, quantity, days since bought, list price, return deadline in days]
const STOCK = [
  ["Acoustic guitar, 3/4 size", guitar, "#f7eee3", "Garage sale", 3500, 1, 6, 12000, null],
  ["Running shoes, new, size 10", shoes, "#e6f5ec", "Outlet store", 2999, 2, 11, 7500, 3],
  ["Pour-over coffee set", coffee, "#fbf3dc", "Clearance aisle", 1450, 3, 18, 3900, 24],
  ["Hardcover cookbook collection", book, "#fde9e4", "Library sale", 800, 1, 75, 4200, null],
  ["Canvas travel backpack, new", backpack, "#ece9f8", "Outlet store", 2200, 1, 4, 6400, 40],
]

const EXPENSES = [
  ["Poly mailers, 100 pack", "Packaging", 1899, 3],
  ["Shipping boxes, assorted", "Shipping Supplies", 3450, 16],
  ["Thermal label rolls", "Shipping Supplies", 2499, 60],
]

// [purpose, miles, days ago, from, to]
const TRIPS = [
  ["Garage Sale & Yard Sale Sourcing", 18.4, 1, "Home", "Oak Street sales"],
  ["Thrift Store Sourcing", 12.6, 8, "Home", "Goodwill, Main St"],
  ["Thrift Store Sourcing", 27.2, 25, "Home", "Estate sale, Lake Rd"],
]
const MILE_RATE_CENTS = 76

async function ask(label, { hidden = false } = {}) {
  if (!process.stdin.isTTY) throw new Error(`${label} is missing. Run this in a terminal.`)
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  try {
    return await new Promise((resolve) => {
      rl.question(`${label}: `, resolve)
      if (hidden) rl._writeToOutput = () => {} // don't echo what's typed
    })
  } finally {
    rl.close()
    if (hidden) process.stdout.write("\n")
  }
}

const must = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.message}`)
  return data
}

function tile(icon, color) {
  const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;")
  const shapes = icon.node
    .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([k]) => k !== "key").map(([k, v]) => `${k}="${esc(v)}"`).join(" ")}/>`)
    .join("")
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"><rect width="900" height="900" fill="${color}"/>
    <g transform="translate(210 210) scale(20)" fill="none" stroke="#15171c" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${shapes}</g></svg>`
  return sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toBuffer()
}

async function main() {
  const url = process.env.SUPABASE_URL || (await ask("Supabase project URL (https://….supabase.co)")).trim()
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || (await ask("Publishable (anon) key")).trim()
  if (/^sb_secret_/.test(key)) throw new Error("That's a secret key. Use the publishable one.")
  const email = (process.env.REVIEW_EMAIL || (await ask("Reviewer email"))).trim().toLowerCase()
  if (!/review/.test(email.split("@")[0])) throw new Error('This erases the account first, so the email must have "review" before the @.')
  const password = process.env.REVIEW_PASSWORD || (await ask("Reviewer password (hidden)", { hidden: true }))

  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const { user } = must(await db.auth.signInWithPassword({ email, password }), "Couldn't sign in")
  const uid = user.id
  const mine = (table) => db.from(table).delete().eq("user_id", uid)

  if (process.stdin.isTTY && !process.env.REVIEW_EMAIL) {
    const { count } = await db.from("items").select("id", { count: "exact", head: true }).eq("user_id", uid)
    const yes = await ask(`${email} has ${count ?? 0} items. Erase everything in it and add sample data? Type yes`)
    if (yes.trim().toLowerCase() !== "yes") return console.log("Stopped. Nothing changed.")
  }

  for (const t of ["incoming_orders", "items", "hauls", "expenses", "subscriptions"]) must(await mine(t), `Clearing ${t}`)
  for (;;) {
    const files = must(await db.storage.from(BUCKET).list(uid, { limit: 100 }), "Listing photos")
    if (!files.length) break
    const gone = must(await db.storage.from(BUCKET).remove(files.map((f) => `${uid}/${f.name}`)), "Removing photos")
    if (!gone.length) throw new Error("Old photos couldn't be removed")
  }

  const photo = async (icon, color) => {
    const path = `${uid}/${randomUUID()}.jpg`
    must(await db.storage.from(BUCKET).upload(path, await tile(icon, color), { contentType: "image/jpeg" }), "Uploading a photo")
    return path
  }

  // Oldest first, one at a time: a trigger numbers items in the order they arrive.
  for (const [title, icon, color, store, cost, bought, site, price, label, sold] of [...SOLD].reverse()) {
    const row = {
      user_id: uid, title, store, status: "sold", quantity: 1, cost_cents: cost, purchased_at: daysAgo(bought),
      sale_price_cents: price, label_cost_cents: label, sold_at: daysAgo(sold), shipped_at: daysAgo(sold),
      photo_paths: [await photo(icon, color)], ...SITES[site],
    }
    must(await db.from("items").insert(row), `Adding ${title}`)
  }
  for (const [title, icon, color, store, cost, quantity, bought, list, due] of [...STOCK].reverse()) {
    const row = {
      user_id: uid, title, store, status: "inventory", quantity, cost_cents: cost, purchased_at: daysAgo(bought),
      list_price_cents: list, returnable: due !== null, return_deadline: due === null ? null : dayAhead(due),
      photo_paths: [await photo(icon, color)],
    }
    must(await db.from("items").insert(row), `Adding ${title}`)
  }
  must(await db.from("expenses").insert([
    ...EXPENSES.map(([title, category, amount_cents, ago]) => ({ user_id: uid, kind: "expense", title, category, amount_cents, spent_at: daysAgo(ago) })),
  ]), "Adding expenses")
  must(await db.from("expenses").insert(TRIPS.map(([purpose, miles, ago, start_location, end_location]) => ({
    user_id: uid, kind: "mileage", title: `Mileage: ${purpose}`, category: "Travel", miles, rate_cents: MILE_RATE_CENTS,
    amount_cents: Math.round(miles * MILE_RATE_CENTS), spent_at: daysAgo(ago), start_location, end_location,
  }))), "Adding trips")
  must(await db.from("subscriptions").insert({ user_id: uid, name: "Photo editing app", amount_cents: 900, started_at: daysAgo(90).slice(0, 10) }), "Adding a subscription")
  must(await db.from("incoming_orders").insert({
    user_id: uid, retailer: "Outlet store", order_number: "SAMPLE-1042", ordered_at: daysAgo(2), status: "ordered",
    total_cents: 5998, lines: [{ title: "Running shoes, new, size 9", quantity: 2, estValueCents: 7500 }],
  }), "Adding an incoming order")
  // A bracket is set so the first-run question doesn't cover the dashboard, and no emails go out.
  must(await db.from("settings").upsert({
    user_id: uid, tax_bracket: 0.22, tax_bracket_set: true, email_recap: false, email_tax_reminders: false, email_alerts: false, email_returns: false,
  }), "Saving settings")
  await db.auth.signOut({ scope: "local" })
  console.log(`Done: ${SOLD.length} sales, ${STOCK.length} items in stock, ${EXPENSES.length} expenses and ${TRIPS.length} trips.`)
}

main().catch((e) => {
  console.error(`Stopped: ${e.message}`)
  process.exit(1)
})
