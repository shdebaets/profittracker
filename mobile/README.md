# FlipLedger phone app

A thin Capacitor app around the live site (https://profit.emoneydeals.com). Everything else is the
normal web app; the one native extra is an **eBay window** (`@capgo/inappbrowser`) that reads eBay
sold searches signed in as the member, the same way the Chrome extension does on desktop
(`lib/native-ebay.ts`, `lib/sold-browser.ts`). With it, comps on phones cost nothing (no paid
sold-data requests).

## How a lookup works in the app

1. The member comps an item. The app opens eBay's sold search for it in a hidden eBay window.
2. `collectSoldPage` (`lib/comps/collect-sold.ts`) reads the sold cards and eBay's result count and
   sends them back. One eBay page per product, at most once every 12 hours, shared with everyone.
3. If eBay wants a sign-in or a captcha, the window slides up so the member can finish it. The
   eBay sign-in is kept, so this is usually once.

## Build (needs a Mac for iOS)

```bash
cd mobile
npm install
npx cap add android    # first time only
npx cap sync
npx cap open ios       # Xcode: team is FireFly Flips, LLC (see CLAUDE.md for the TestFlight upload)
npx cap open android   # Android Studio: Run. Signed Google Play build: `./gradlew bundleRelease` (see CLAUDE.md)
```

Accounts: Apple Developer Program ($99/year) and Google Play Console ($25 once).

## Native settings

- iOS (done, in `ios/App/App`): camera, location and save-to-Photos reasons in `Info.plist`; the
  sign-in window plugin `AuthSessionPlugin.swift`, registered by `AppViewController`.
- Android (`android/app/src/main`, built and checked signed in on an emulator Dec 29 2026): camera and location permissions in
  `AndroidManifest.xml`, an intent filter for `com.emoneydeals.flipledger://`, and the sign-in window plugin
  `AuthSessionPlugin.java` (Chrome Auth Tab, Custom Tab fallback), registered in `MainActivity`, which also
  keeps the launch screen up until the first page loads. Build with JDK 21 (`brew install openjdk@21`; Android Studio's bundled JDK is 25, which Gradle 8.14 can't run): `cd android && JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home ./gradlew assembleDebug`.

## Test against a local site

Change `server.url` to `http://localhost:3000` and add `"cleartext": true` in
`ios/App/App/capacitor.config.json` (a generated copy that isn't committed), run `npm run dev`, then
build for the simulator. `npx cap sync ios` puts the live address back. Whop refuses localhost as a
return address, so test a real Whop login on the deployed site.

## Known limits

- Web push doesn't run inside the app's web view. Recap emails still go out; native push would
  need `@capacitor/push-notifications` plus APNs/FCM keys.
- Reading eBay pages is against eBay's user agreement for automated access. Keep it to one page
  per lookup at the member's own pace, never in the background on a loop.
- App Store review: describe the eBay window as "look up sold prices on eBay while signed in to
  your own account". Sign in with Whop and eBay connect open in iOS's
  secure sign-in window and return to the app.
