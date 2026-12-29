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

## Reviewer login for the App Store and Google Play

1. Merge and deploy, then set `REVIEW_LOGIN_EMAIL` in Vercel (Production) and redeploy. The email needs
   "review" before the @, e.g. a `+review` address you control.
2. Supabase → Authentication → Users → Add user: that email, a strong password, Auto Confirm on.
   The Email provider must be on, with new sign-ups as they are.
3. `npm run review:data` fills the account. It asks for the project URL, publishable key, email and
   password, and erases what was in the account. Run it before each submission.
4. In the phone app, tap **App reviewer sign-in** under the Whop button and check the login works.
5. Enter the email and password in App Store Connect (App Review → Sign-in required) and Play Console
   (App content → App access). Never put the password in this repo.

If a reviewer tests Settings → Delete account, the login is gone: repeat steps 2 and 3.
To switch it off, remove `REVIEW_LOGIN_EMAIL` and redeploy.

Notes to paste for reviewers:

> FlipLedger is a free companion app for existing FlipLedger members. Members sign in with Whop, our
> membership system. Whop can email a one-time code, so we made a separate login for review: on the
> sign-in screen, tap "App reviewer sign-in" below the Whop button, then use the email and password
> provided. The account has full access and contains sample data. Nothing is sold in the app.
> To test account deletion: Settings → Delete account. This permanently removes the review account,
> so please test it last.

## Known limits

- Web push doesn't run inside the app's web view. Recap emails still go out; native push would
  need `@capacitor/push-notifications` plus APNs/FCM keys.
- Reading eBay pages is against eBay's user agreement for automated access. Keep it to one page
  per lookup at the member's own pace, never in the background on a loop.
- App Store review: describe the eBay window as "look up sold prices on eBay while signed in to
  your own account". Sign in with Whop and eBay connect open in iOS's
  secure sign-in window and return to the app.
