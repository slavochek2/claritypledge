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
# The page sends a signed-in TEST session to this address, so it must be exactly the self-hosted TEST
# server. The repo's resolver (P1591) judges the very value read above, not a second read of the
# file: it gets that value as both address lines and answers "selfhosted" only when it equals the
# self-hosted server's fixed address.
# shellcheck source=../../scripts/lib/active-test.sh
source scripts/lib/active-test.sh
addr_file="$(mktemp)"
printf 'VITE_SUPABASE_URL=%s\nSELFHOSTED_TEST_ORIGIN=%s\n' "$test_url" "$test_url" > "$addr_file"
target="$(CP_ACTIVE_TEST_FILE="$addr_file" active_test_target)" || target=""
rm -f "$addr_file"
[[ -n "$target" ]] || { echo "build-test-host: the TEST address in .env.test.local is not the self-hosted server's; refusing" >&2; exit 1; }
[[ "$target" == selfhosted ]] || { echo "build-test-host: .env.test.local names the $target TEST server; the proof uses the self-hosted one" >&2; exit 1; }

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
  if [[ -n "${anon_file:-}" ]]; then rm -f "$anon_file"; fi
  if [[ -n "$old" && -e "$old" && ! -e "$out" ]]; then mv "$old" "$out"; fi
  # The out-dir is in place (old or new), so whatever sits at the aside path is spare.
  if [[ -n "$old" && -e "$out" ]]; then rm -rf "$old"; fi
}
trap cleanup EXIT

# The page and the bundle publish the anon key, so the build stops before either is made unless the
# values the site build will use are the checked ones. Vite resolves the proof build's own config,
# so its env is exactly what the build bakes in: every env file merged for --mode test, any exported
# VITE_ value, and the P1672 TEST-lane values the site config applies first. Its address must equal
# the checked address above, and its key must be a public one: a JWT whose role is "anon", or a
# publishable key. A service-role key in the anon slot would otherwise go out in public JavaScript.
# The page step then uses the same checked key, from a private temp file rather than another read,
# and the site build is handed both checked values as exported variables, which Vite ranks above
# every env file, so an edit to the TEST settings during the build cannot reach the bundle.
anon_file="$(mktemp)"
P1738_MARKER="$marker" node --input-type=module -e "
import { resolveConfig } from 'vite';
import { writeFileSync } from 'node:fs';
const { env } = await resolveConfig({ configFile: 'android/proof/vite.proof.config.ts', mode: 'test' }, 'build', 'production');
writeFileSync(process.argv[1], JSON.stringify({ url: env.VITE_SUPABASE_URL ?? '', anon: env.VITE_SUPABASE_ANON_KEY ?? '' }), { mode: 0o600 });
" "$anon_file"
python3 - "$anon_file" "$test_url" <<'PY'
import base64, json, re, sys
path, test_url = sys.argv[1:3]
env = json.load(open(path))
if env['url'] != test_url:
    sys.exit('build-test-host: the site build would use a different TEST address than the checked one; refusing')
key, role = env['anon'], None
if not re.fullmatch(r'[A-Za-z0-9._-]+', key):
    sys.exit('build-test-host: VITE_SUPABASE_ANON_KEY is missing or not a plain token; refusing')
if key.count('.') == 2:
    try:
        payload = key.split('.')[1]
        role = json.loads(base64.urlsafe_b64decode(payload + '=' * (-len(payload) % 4))).get('role')
    except Exception:
        role = None
if not (role == 'anon' or (key.count('.') != 2 and key.startswith('sb_publishable_'))):
    sys.exit('build-test-host: VITE_SUPABASE_ANON_KEY is not a public anon key; refusing to publish it')
open(path, 'w').write(key)
PY
P1738_MARKER="$marker" VITE_STORE_APP_PACKAGE="com.claritypledge.app.test" VITE_SUPABASE_URL="$test_url" VITE_SUPABASE_ANON_KEY="$(<"$anon_file")" npx --no-install vite build --mode test --config android/proof/vite.proof.config.ts --outDir "$staging" --emptyOutDir

python3 - "$staging" "$sha256" "$test_url" "$marker" "$anon_file" <<'PY'
import json, os, re, sys
from urllib.parse import urlsplit
out, sha, test_url, marker, anon_file = sys.argv[1:6]
host = urlsplit(test_url).netloc  # validated before the build
livekit_host = 'livekit.136-85-1-126.sslip.io'  # P1882: the same address as scripts/selfhosted/livekit.sh
os.makedirs(os.path.join(out, '.well-known'), exist_ok=True)
links = [{
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": {"namespace": "android_app", "package_name": pkg, "sha256_cert_fingerprints": [sha]},
} for pkg in ("com.claritypledge.app.proof.twa", "com.claritypledge.app.proof.cap",
             # P1738 Part A: the real app's test build (android/app, flavor apptest).
             "com.claritypledge.app.test")]
json.dump(links, open(os.path.join(out, '.well-known', 'assetlinks.json'), 'w'), indent=2)

# Criterion 5's proof page, with the TEST server and its public anon key filled in (the bundle
# already carries both). The key is the one checked before the build.
anon = [open(anon_file).read()]

# Every file about to be published is checked last, before anything is published (a failure
# discards the staging build): no secret-style key, no private key or service-account key file, no
# token-shaped string or publishable key other
# than the checked key, and one file of the site build itself carrying the checked address and key
# together. It reads strings, not code: which address a file hands the client is settled by the
# exported values above.
import base64
def scan_published(out, key_b, url_b, own_pages):
    jwt_re = re.compile(rb'eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}')
    client_found = False
    for dirpath, _, files in os.walk(out):
        for name in files:
            data = open(os.path.join(dirpath, name), 'rb').read()
            # A key, not the bare prefix: supabase-js 2.120 carries the prefix itself in its key-type check (P1848).
            if re.search(rb'sb_secret_[A-Za-z0-9_-]{6,}', data):
                sys.exit(f'build-test-host: the built {name} contains a secret-style key; refusing to publish')
            # The proof's other credential: a Google service-account key file, or its private key.
            if re.search(rb'-----BEGIN [A-Z ]*PRIVATE KEY-----|"private_key"\s*:|"type"\s*:\s*"service_account"', data):
                sys.exit(f'build-test-host: the built {name} contains a private key or a service-account key; refusing to publish')
            for tok in jwt_re.findall(data):
                if tok == key_b:
                    continue
                payload = tok.split(b'.')[1].decode()
                try:
                    role = json.loads(base64.urlsafe_b64decode(payload + '=' * (-len(payload) % 4))).get('role')
                except Exception:
                    role = 'unreadable'
                sys.exit(f'build-test-host: the built {name} contains a token other than the checked key (role {role!r}); refusing to publish')
            for pub in re.findall(rb'sb_publishable_[A-Za-z0-9_-]+', data):
                if pub != key_b:
                    sys.exit(f'build-test-host: the built {name} contains a publishable key other than the checked one; refusing to publish')
            if dirpath == out and name in own_pages:
                continue
            if key_b in data and url_b in data:
                client_found = True
    if not client_found:
        sys.exit('build-test-host: no built file carries the checked TEST address together with the checked key; refusing to publish')
web = os.path.join('android', 'proof', 'web')
html = open(os.path.join(web, 'proof-push.html')).read()
js = open(os.path.join(web, 'proof-push.js')).read()
for placeholder, value in (('__P1738_SUPABASE_URL__', test_url.rstrip('/')), ('__P1738_ANON_KEY__', anon[0])):
    assert js.count(placeholder) == 1, placeholder
    js = js.replace(placeholder, value)
open(os.path.join(out, 'proof-push.html'), 'w').write(html)
open(os.path.join(out, 'proof-push.js'), 'w').write(js)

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
                # P1882: TEST's calls go to our own LiveKit server. Production's policy does not change.
                if directive == 'connect-src':
                    extra += f' https://{livekit_host} wss://{livekit_host}'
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
scan_published(out, anon[0].encode(), test_url.encode(), {'proof-push.html', 'proof-push.js'})
PY

# Publish: copy the deploy link into the new build, move the previous build aside, and put it back
# if the swap fails. One build per out-dir at a time (a single operator runs this proof).
if [[ -d "$out/.vercel" ]]; then
  # The link decides which site a later upload from this folder reaches: carry it only if it names
  # the test host.
  linked="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("projectName",""))' "$out/.vercel/project.json" 2>/dev/null || true)"
  [[ "$linked" == claritypledge-app-test ]] || { echo "build-test-host: $out is linked to a Vercel project other than claritypledge-app-test; refusing" >&2; exit 1; }
  cp -RP "$out/.vercel" "$staging/"
fi
if [[ -e "$out" ]]; then
  old="$(mktemp -d "$out_parent/.$(basename "$out").old.XXXXXX")"; rmdir "$old"; mv "$out" "$old"
fi
if ! mv "$staging" "$out"; then
  if [[ -n "$old" ]]; then mv "$old" "$out"; fi
  echo "build-test-host: could not put the new build in place; the previous build is unchanged" >&2; exit 1
fi
trap - EXIT
rm -f "$anon_file"  # the success path turns cleanup off, so the key file goes here too
if [[ -n "$old" ]]; then rm -rf "$old"; fi
echo "build-test-host: ok: marker $marker in index.html; assetlinks for 2 apps; TEST host added to the content policy; proof-push page added"
