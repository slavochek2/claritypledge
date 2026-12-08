#!/bin/bash
# P1738: build the signed Play bundle (store flavor, claritypledge.com) for upload to the internal track.
# The upload key's password is read from the locked keychain: macOS shows a dialog naming python; answer Allow.
# Output: android/app/android/app/build/outputs/bundle/storeRelease/app-store-release.aab
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
COMMON="$(git rev-parse --path-format=absolute --git-common-dir)"
STORE_FILE="$(dirname "$COMMON")/.private/android/play-upload.jks"
[ -r "$STORE_FILE" ] || { echo "build-store-bundle: no upload key at $STORE_FILE" >&2; exit 1; }
source "$ROOT/scripts/keyring.sh"
KEYRING_REASON="sign the Clarity Pledge Play bundle (P1738)" keyring_require PLAY_UPLOAD_KEY_PASSWORD
export PLAY_UPLOAD_STORE_FILE="$STORE_FILE"
cd "$ROOT/android/app/android"
JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21}" ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-/opt/homebrew/share/android-commandlinetools}" \
  ./gradlew -q --no-daemon :app:bundleStoreRelease   # no daemon: a daemon would keep the password in its environment
unset PLAY_UPLOAD_KEY_PASSWORD
AAB="app/build/outputs/bundle/storeRelease/app-store-release.aab"
# The bundle must be signed by the upload key itself, not merely signed (a debug key would also verify).
UPLOAD_SHA256="7F:0C:B9:C3:02:41:AF:CA:12:F0:0B:CB:D2:56:FD:42:45:A3:99:24:C3:33:E5:87:34:9A:5E:20:3F:8E:8E:C2"
got="$(unzip -p "$AAB" 'META-INF/*.RSA' | "${JAVA_HOME:-/opt/homebrew/opt/openjdk@21}/bin/keytool" -printcert | sed -n 's/^[[:space:]]*SHA256: //p' | head -1)"
[ "$got" = "$UPLOAD_SHA256" ] || { echo "build-store-bundle: bundle is not signed by the upload key (got: ${got:-none})" >&2; exit 1; }
echo "build-store-bundle: signed by the upload key: $ROOT/android/app/android/$AAB"
