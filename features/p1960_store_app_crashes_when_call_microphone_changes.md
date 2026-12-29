---
status: week
type: bug
rank: 486
severity: high
date_reported: 2026-12-29
created_date: 2026-12-29
drafted_by: opus
exec_model: sonnet
exec_effort: medium
tags: [calls, android, crash, store-app]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1960: The Android app crashes mid-call when the call's microphone changes

## Summary

The store app (version 1.7) crashed about 25 seconds into a one-to-one video call. Android restarted it and the call dropped for that person until the page rejoined. The crash is in `CallSound.mic()`, which reads the recording's microphone twice and can get a device the first time and none the second. Found while investigating P1956; that spec holds the crash log.

## Root Cause

`android/app/android/app/src/main/java/com/claritypledge/app/CallSound.java:257`:

```java
if (r.getAudioDevice() != null) id = inputId(r.getAudioDevice().getType());
```

`AudioRecordingConfiguration.getAudioDevice()` is called twice. Per the Android source (not re-read this session: UNVERIFIED), it looks the device up again on every call among the inputs present at that moment, and answers null when that device is gone. So the microphone can disappear between the null check and the second call, which then dereferences null.

**Evidence.** The founder's Galaxy S25 Ultra, store app 1.7, crash buffer, 2026-12-29 16:03:13 local (09:03:13 UTC), production call `6685a017…`:

```
FATAL EXCEPTION: main
Process: com.claritypledge.app, PID: 5341
java.lang.NullPointerException: Attempt to invoke virtual method 'int android.media.AudioDeviceInfo.getType()' on a null object reference
  at com.claritypledge.app.CallSound.mic(CallSound.java:257)
  at com.claritypledge.app.CallSound.state(CallSound.java:214)
  at com.claritypledge.app.CallSound.lambda$new$1(CallSound.java:63)
  ... android.os.Handler.handleCallback
```

The path is the `tell` runnable (line 63), posted 200 ms after any audio change by `changed()`. The change can be a device added or removed, a recording configuration change, a mode change or a communication-device change (`watch()`, lines 100 to 123). Android restarted the app. The page's `chat_call_seen` row went `gone`, and the page rejoined at 09:03:23 under the same login session. It was the only crash logged that day.

A grep of `src/main/java` finds no other double read of a live audio device: `getCommunicationDevice()` (line 247) and the device loops (lines 241, 269, 278) each read once.

## Invariants

- Nothing in `CallSound` may end the call or the app because Android reported a device that has since gone. A missing device reads as "not known" (`null`), which `state()` and its callers already accept.

## Reproduction Steps

1. Android 12 or newer, store app 1.7 signed in, a one-to-one call answered so `CallSound` is live.
2. Change the call's microphone while it records: connect or disconnect earbuds or a headset, or let Android re-route the call's microphone.
3. Observe: if the device disappears between the two `getAudioDevice()` calls on line 257, the app process dies with the stack above and the call drops for this person.

**Reproduction rate:** timing-dependent; observed once in production. A unit test can make it certain (Fix Approach).

## Expected Behavior

The app keeps running. A microphone that has just gone is reported as none, and the call goes on.

## Actual Behavior

The app process crashes (`NullPointerException` at `CallSound.java:257`). Android restarts it and the person drops out of the call until it rejoins. On 2026-12-29 the founder said: *"on my side first was connected, then i disconnected."*

## Affected Files

- `android/app/android/app/src/main/java/com/claritypledge/app/CallSound.java:257` (`mic()`)
- `android/app/android/app/src/test/java/com/claritypledge/app/CallSoundTest.java`: the test goes here

## Severity

**High.** It kills the whole app mid-call on any Android 12+ phone with app 1.7 whenever the call's microphone changes, which earbuds do routinely.

## Fix Approach

Read the device once into a local: `AudioDeviceInfo d = r.getAudioDevice(); if (d != null) id = inputId(d.getType());`.

**Test seam.** The Android tests use plain JUnit only (`testImplementation "junit:junit:..."`, no Mockito, no Robolectric, no `unitTests.returnDefaultValues`). So `AudioRecordingConfiguration` cannot be built in a test. Pull the per-recording read into a small package-private static that takes the device supplier, for example `static String micOf(Supplier<AudioDeviceInfo> device)`, called once per recording. The test passes a supplier that answers a device first and null after, and asserts there is no exception. With the current double read, the same supplier makes the test throw, which is the failing canary `/reproduce` needs. Construct no `AudioDeviceInfo` in the test: answer null on the first read too, and check the type is never read. Or keep the seam at the type level (`Supplier<Integer>`), whichever the Android stubs allow; verify by running the test.

The fix reaches phones only in a new store app version. `/push` step 7.5 builds it and asks before it goes to everyone.

## Acceptance Criteria

- [ ] `CallSoundTest` has a case for a recording whose microphone is gone by the second read; it fails on the current code and passes after the fix
- [ ] The Android unit tests all pass (`./gradlew testDebugUnitTest` in `android/app/android`)
- [ ] A one-to-one call on an Android phone with the new app version survives connecting and disconnecting earbuds mid-call (no app restart in `adb logcat -b crash`)
- [ ] A new store app version with the fix is built and in internal testing
