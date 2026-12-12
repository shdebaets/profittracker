"use client"

import { useSyncExternalStore } from "react"

// The FlipLedger phone app (Capacitor, mobile/) loads this live site in a web view. Capacitor puts
// its native plugins on window.Capacitor, so this code only does anything inside the app.
// AuthSession is our own plugin (mobile/ios/App/App/AuthSessionPlugin.swift).

type Plugins = {
  AuthSession?: { start(o: { url: string; scheme: string }): Promise<{ url: string }> }
  Filesystem?: { writeFile(o: { path: string; data: string; directory: "CACHE" }): Promise<{ uri: string }> }
  Share?: { share(o: { title?: string; files: string[] }): Promise<unknown> }
}
type CapacitorGlobal = { isNativePlatform?: () => boolean; Plugins?: Plugins }

const SCHEME = "com.emoneydeals.flipledger" // same as APP_SCHEME in lib/app-auth.ts

function plugins(): Plugins | null {
  if (typeof window === "undefined") return null
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor
  return cap?.isNativePlatform?.() ? (cap.Plugins ?? {}) : null
}

/** True anywhere inside the phone app. */
export const isPhoneApp = () => !!plugins()

const never = () => () => {}
/** isPhoneApp for rendering: false on the server and the first paint, so hydration matches. */
export const usePhoneApp = () => useSyncExternalStore(never, isPhoneApp, () => false)

/** True when the app has the secure sign-in window. Without it, links work as on the website. */
export const hasAuthWindow = () => !!plugins()?.AuthSession

/**
 * Opens a sign-in page in the phone's secure window (Google refuses sign-in inside an app's web
 * view) and returns what the server handed back. Null when the person closed the window.
 */
export async function openAuthWindow(url: string): Promise<URLSearchParams | null> {
  try {
    const res = await plugins()!.AuthSession!.start({ url, scheme: SCHEME })
    return new URL(res.url).searchParams
  } catch (e) {
    if ((e as { code?: string }).code === "CANCELLED") return null
    throw e
  }
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

/** A secret that stays in the app, and the challenge the server seals the sign-in code for. */
export async function newVerifier() {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))
  return { verifier, challenge: base64url(new Uint8Array(hash)) }
}

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "")
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })

/**
 * The app's web view can't download files, so hand them to the phone's share sheet (Save to Files,
 * Mail, AirDrop…). False outside the app, so callers fall back to their web behavior.
 */
export async function shareInPhoneApp(files: File[], title?: string): Promise<boolean> {
  const p = plugins()
  if (!p?.Filesystem || !p.Share || !files.length) return false
  const uris: string[] = []
  for (const f of files) {
    const path = f.name.replace(/[^\w.-]+/g, "-")
    uris.push((await p.Filesystem.writeFile({ path, data: await toBase64(f), directory: "CACHE" })).uri)
  }
  try {
    await p.Share.share({ title, files: uris })
  } catch (e) {
    if (!/cancel/i.test((e as Error).message ?? "")) throw e // closing the sheet isn't an error
  }
  return true
}
