# Clarity Pledge Android app (P1738 Part A)

A Capacitor shell that loads the live website. No ringing yet (that is Part B). App ID
`com.claritypledge.app`, name "Clarity Pledge", launcher label "Clarity".

## Build

The host is a build setting. One build trusts exactly one host (`BuildConfig.TRUSTED_HOST`):

| Flavor | Host | Application ID |
|---|---|---|
| `store` | `claritypledge.com` | `com.claritypledge.app` |
| `apptest` | `app-test.claritypledge.com` | `com.claritypledge.app.test` |

(Gradle forbids a flavor name starting with "test", hence `apptest`.)

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@21 ANDROID_SDK_ROOT=/opt/homebrew/share/android-commandlinetools
cd android/app/android
./gradlew :app:assembleApptestDebug   # test host, debug-signed
./gradlew :app:assembleStoreDebug     # store host, debug-signed
./gradlew :app:bundleStoreRelease     # store bundle; signing is set up outside the repo
```

`node_modules` (Capacitor 8.6.3, see `package.json`) must exist in `android/app/`. In this checkout it is
a symlink to `android/proof/capacitor/node_modules`. A fresh clone also needs `npx cap sync android`
once, which writes the gitignored generated files (`assets/public`, `capacitor.plugins.json`,
`res/xml/config.xml`).

## Firebase

`google-services.json` is copied into `android/app/android/app/` by hand (from `.private`) and is
gitignored. Without it the build works and the page's `getInfo` reports `tokenError`.

## Notes

- The trusted host feeds the loaded address, the App Links host (sign-in paths `/auth/verify` and
  `/auth/event-link` only, never `/`) and the bridge origin check, so they cannot disagree.
- The native plugin `StoreShell` (its methods are listed in `StoreShellPlugin.java`) refuses with `origin`
  unless the WebView is at `https://<TRUSTED_HOST>`. The page's side of the names is checked by
  `src/tests/p1910-app-page-contract.test.ts` for the call window and the status bar.
- Can't reach the site: a native "Can't reach Clarity Pledge" screen with Retry.
- Message notifications (P1930, `MessageNotice.java`): a `message` push shows one notification per chat, tag `msg:<chat>`,
  channel "Messages". The page tells the app which chat is in view (`setChatInView`) and
  when one was read (`clearChat`), and hears a tap (`openChat`).

## Phone check of a page change

A page change shows in the app only once the app's host serves it, so a branch is checked through the
test app. Proven on P1921 (2026-12-26):

1. Agree the phone and `app-test` with other sessions first; both are shared.
2. `android/proof/build-test-host.sh <A-Z> <scratch dir>` from the branch's worktree, then copy a
   `.vercel/project.json` linked to the `claritypledge-app-test` project into that dir and
   `vercel deploy --prod --yes` there. Check the served label (`proof build X`) and that
   `/.well-known/assetlinks.json` names the same apps as before.
   Run it from inside that dir: `vercel --cwd` from the repo sends the repo's own `vercel.json`, and the page then
   cannot reach the TEST server. A bad page stays in the app's service worker; clear the test app's data (P1930).
3. Build `assembleApptestDebug` (from main unless the native code changed) and `adb install -r` it.
4. Sign the app in without email: a password grant for a TEST account written into the page's
   `sb-<host>-auth-token` storage over the WebView's DevTools socket (`webview_devtools_remote_<pid>`).
5. Read the page over the same socket several times a second while the founder acts; a screen that
   lasts a second is otherwise missed. End a test call from the page, never by killing the other
   side, or the server keeps the call open and the next one joins it instead of ringing.
