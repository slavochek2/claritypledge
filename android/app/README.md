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
