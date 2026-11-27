#!/usr/bin/env bash
# android/proof/build-test-host.sh — P1738 Part 0: build the site for the proof test host.
#
#   android/proof/build-test-host.sh <marker A-Z> <out-dir>
#
# Builds the site against the active TEST server (vite --mode test reads .env.test.local), with the
# proof marker, then adds what the test host needs and the production build does not have:
#   - .well-known/assetlinks.json naming the two proof apps and the local debug signing key, so
#     Android can verify that the site and the apps belong together;
#   - a vercel.json for a static deploy: the site's own headers, with the TEST server added to the
#     content policy (production allows only Supabase's hosted domain), and the app's page fallback.
# It deploys nothing. The caller deploys <out-dir> to the separate test project, never to the
# production project.
# Output contract (shell-safety.md): status lines carry no redirect or pipe tokens.
set -euo pipefail

marker="${1:-}"; out="${2:-}"
[[ "$marker" =~ ^[A-Z]$ ]] || { echo "usage: build-test-host.sh <marker A-Z> <out-dir>" >&2; exit 2; }
[ -n "$out" ] || { echo "usage: build-test-host.sh <marker A-Z> <out-dir>" >&2; exit 2; }

root="$(git rev-parse --show-toplevel)"
# The out-dir is deleted and rebuilt, so resolve it against the caller's directory (before the cd
# below) and refuse anything that is not a dedicated build folder outside the repo.
case "$out" in /*) ;; *) out="$PWD/$out" ;; esac
out_parent="$(cd "$(dirname "$out")" 2>/dev/null && pwd -P)" || { echo "build-test-host: the out-dir's parent folder does not exist" >&2; exit 2; }
out="$out_parent/$(basename "$out")"
root_real="$(cd "$root" && pwd -P)"; home_real="$(cd "$HOME" && pwd -P)"
case "$(basename "$out")" in .|..|'') echo "build-test-host: refusing out-dir $out" >&2; exit 2 ;; esac
if [[ "$out" == "/" || "$out" == "$home_real" || "$out" == "$root_real" || "$root_real/" == "$out/"* || "$out/" == "$root_real/"* ]]; then
  echo "build-test-host: refusing out-dir $out (must be a build folder outside the repo, not a parent of it or the home folder)" >&2; exit 2
fi
[[ -L "$out" ]] && { echo "build-test-host: refusing out-dir $out (a symlink)" >&2; exit 2; }
[[ -e "$out" && ! -d "$out" ]] && { echo "build-test-host: refusing out-dir $out (exists and is not a folder)" >&2; exit 2; }
[[ ! -d "$out" || ( -r "$out" && -x "$out" ) ]] || { echo "build-test-host: refusing out-dir $out (cannot read it)" >&2; exit 2; }
# Ours means empty, only the deploy link (.vercel), or an earlier proof build (a real index.html
# carrying the marker).
if [[ -d "$out" && -n "$(ls -A "$out" | grep -vxF '.vercel' || true)" ]] \
    && ! { [[ -f "$out/index.html" && ! -L "$out/index.html" ]] && grep -qs 'proof build [A-Z]' "$out/index.html"; }; then
  echo "build-test-host: refusing out-dir $out (not empty and not an earlier proof build)" >&2; exit 2
fi
cd "$root"
[[ -f .env.test.local ]] || { echo "build-test-host: .env.test.local not found" >&2; exit 1; }
# Vite lets an exported variable win over the env file, so the bundle could point at a server the
# content policy below does not name. Build only from the file.
if grep -q '^VITE_' < <(env); then
  echo "build-test-host: a VITE_ variable is exported in this shell; unset it so the build reads only the env files" >&2; exit 1
fi

# The TEST server origin, read from the env file the build uses (never printed with a key).
# Checked before anything is deleted: the host goes into a content policy, so it must be a plain
# hostname (optional port), nothing that could end a directive or add a source.
test_url="$(python3 - <<'PY'
import re
from urllib.parse import urlsplit
# More than one definition is refused: Vite would use the last, and guessing is how the policy and
# the bundle end up naming different servers. Spaces around "=" count, as dotenv accepts them.
found = [m.group(1).strip(chr(34) + chr(39)) for line in open('.env.test.local')
         if (m := re.match(r'(?:export\s+)?VITE_SUPABASE_URL\s*=\s*(\S*)', line.strip()))]
if len(found) == 1:
    url = found[0]; p = urlsplit(url)
    if p.scheme == 'https' and p.path in ('', '/') and not p.query and not p.fragment \
            and re.fullmatch(r'[a-z0-9.-]+(:[0-9]{1,5})?', p.netloc):
        print(url)
PY
)"
[[ -n "$test_url" ]] || { echo "build-test-host: VITE_SUPABASE_URL in .env.test.local is missing, defined more than once, or not a plain https origin" >&2; exit 1; }
case "$test_url" in *supabase.co*) echo "build-test-host: .env.test.local points at hosted Supabase; refusing (the proof uses the self-hosted TEST server)" >&2; exit 1 ;; esac

# The debug key's SHA-256: the proof apps are local debug builds (Part 0 runs on a local build).
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"
sha256="$("$JAVA_HOME/bin/keytool" -list -v -keystore "$HOME/.android/debug.keystore" -alias androiddebugkey \
  -storepass android -keypass android 2>/dev/null | sed -n 's/^[[:space:]]*SHA256: //p')"
[[ "$sha256" =~ ^([0-9A-F]{2}:){31}[0-9A-F]{2}$ ]] || { echo "build-test-host: could not read the debug key fingerprint" >&2; exit 1; }

# Build into a staging folder next to the out-dir and swap it in only when it is complete, so a
# failed build leaves the previous build and its Vercel project link (.vercel/) untouched.
staging="$(mktemp -d "$out_parent/.$(basename "$out").build.XXXXXX")"
old=""
# On any exit before publishing finishes: drop the staging build, and if the previous build was
# moved aside but nothing took its place, put it back.
cleanup() {
  rm -rf "$staging"
  if [[ -n "$old" && -e "$old" && ! -e "$out" ]]; then mv "$old" "$out"; fi
  # The out-dir is in place (old or new), so whatever sits at the aside path is spare.
  if [[ -n "$old" && -e "$out" ]]; then rm -rf "$old"; fi
}
trap cleanup EXIT
P1738_MARKER="$marker" npx --no-install vite build --mode test --config android/proof/vite.proof.config.ts --outDir "$staging" --emptyOutDir

python3 - "$staging" "$sha256" "$test_url" "$marker" <<'PY'
import json, os, re, sys
from urllib.parse import urlsplit
out, sha, test_url, marker = sys.argv[1:5]
host = urlsplit(test_url).netloc  # validated before the build
os.makedirs(os.path.join(out, '.well-known'), exist_ok=True)
links = [{
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": {"namespace": "android_app", "package_name": pkg, "sha256_cert_fingerprints": [sha]},
} for pkg in ("com.claritypledge.app.proof.twa", "com.claritypledge.app.proof.cap")]
json.dump(links, open(os.path.join(out, '.well-known', 'assetlinks.json'), 'w'), indent=2)

site = json.load(open('vercel.json'))
headers = []
widened = 0
for rule in site.get('headers', []):
    rule = json.loads(json.dumps(rule))
    for h in rule['headers']:
        # Only the site-wide policy names connect-src; the per-page frame-ancestors policies
        # (/point, /story) are left as they are.
        if h['key'] == 'Content-Security-Policy' and 'connect-src ' in h['value']:
            v = h['value']
            for directive in ('connect-src', 'img-src', 'media-src'):
                extra = f' https://{host}' + (f' wss://{host}' if directive == 'connect-src' else '')
                assert f'{directive} ' in v, directive
                v = v.replace(f'{directive} ', f'{directive}{extra} ', 1)
            # The live site's violation reports go to the production endpoint (Reporting-Endpoints
            # names it absolutely); a test host must not send reports there.
            v = re.sub(r'\s*report-(?:uri|to)[^;]*;?', '', v).rstrip('; ')
            h['value'] = v
            widened += 1
    rule['headers'] = [h for h in rule['headers'] if h['key'] != 'Reporting-Endpoints']
    headers.append(rule)
assert widened == 1, f'expected one site-wide content policy, found {widened}'
headers.append({"source": "/.well-known/assetlinks.json",
                "headers": [{"key": "Content-Type", "value": "application/json"}]})
cfg = {
    "headers": headers,
    # The app's own page fallback; the production rewrites that go to /api are left out, because
    # this static deploy has no functions.
    "rewrites": [{"source": "/((?!api|_next|.*\\..*).*)", "destination": "/index.html"}],
}
json.dump(cfg, open(os.path.join(out, 'vercel.json'), 'w'), indent=2)
if f'proof build {marker}' not in open(os.path.join(out, 'index.html')).read():
    sys.exit(f'build-test-host: index.html does not carry the marker "proof build {marker}"')
PY

# Publish: copy the deploy link into the new build, move the previous build aside, and put it back
# if the swap fails. One build per out-dir at a time (a single operator runs this proof).
if [[ -d "$out/.vercel" ]]; then cp -RP "$out/.vercel" "$staging/"; fi
if [[ -e "$out" ]]; then
  old="$(mktemp -d "$out_parent/.$(basename "$out").old.XXXXXX")"; rmdir "$old"; mv "$out" "$old"
fi
if ! mv "$staging" "$out"; then
  if [[ -n "$old" ]]; then mv "$old" "$out"; fi
  echo "build-test-host: could not put the new build in place; the previous build is unchanged" >&2; exit 1
fi
trap - EXIT
if [[ -n "$old" ]]; then rm -rf "$old"; fi
echo "build-test-host: ok: marker $marker in index.html; assetlinks for 2 apps; TEST host added to the content policy"
