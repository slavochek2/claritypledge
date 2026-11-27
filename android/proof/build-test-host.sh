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
cd "$root"

# The TEST server origin, read from the env file the build uses (never printed with a key).
test_url="$(python3 - <<'PY'
import re
for line in open('.env.test.local'):
    m = re.match(r'VITE_SUPABASE_URL=(\S+)', line.strip())
    if m:
        print(m.group(1).strip('"')); break
PY
)"
[[ "$test_url" == https://* ]] || { echo "build-test-host: no https VITE_SUPABASE_URL in .env.test.local" >&2; exit 1; }
case "$test_url" in *supabase.co*) echo "build-test-host: .env.test.local points at hosted Supabase; refusing (the proof uses the self-hosted TEST server)" >&2; exit 1 ;; esac

# The debug key's SHA-256: the proof apps are local debug builds (Part 0 runs on a local build).
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"
sha256="$("$JAVA_HOME/bin/keytool" -list -v -keystore "$HOME/.android/debug.keystore" -alias androiddebugkey \
  -storepass android -keypass android 2>/dev/null | sed -n 's/^[[:space:]]*SHA256: //p')"
[[ "$sha256" =~ ^([0-9A-F]{2}:){31}[0-9A-F]{2}$ ]] || { echo "build-test-host: could not read the debug key fingerprint" >&2; exit 1; }

# Keep the folder's Vercel project link (.vercel/) across the rebuild, or the next deploy is unlinked.
link_keep=""
if [[ -d "$out/.vercel" ]]; then link_keep="$(mktemp -d)"; mv "$out/.vercel" "$link_keep/"; fi
rm -rf "$out"
P1738_MARKER="$marker" npx --no-install vite build --mode test --config android/proof/vite.proof.config.ts --outDir "$out" --emptyOutDir
if [[ -n "$link_keep" ]]; then mv "$link_keep/.vercel" "$out/"; rmdir "$link_keep"; fi

python3 - "$out" "$sha256" "$test_url" <<'PY'
import json, os, sys
out, sha, test_url = sys.argv[1:4]
host = test_url.split('://', 1)[1].rstrip('/')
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
            h['value'] = v
            widened += 1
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
print(f"build-test-host: ok: marker in index.html: {'proof build' in open(os.path.join(out, 'index.html')).read()}; assetlinks for 2 apps; TEST host added to the content policy")
PY
