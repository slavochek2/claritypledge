#!/usr/bin/env bash
# gpu-warm-check.py tries a passing error again and still never reads a lasting failure as clean.
# A local server plays the monitoring API and a stub plays gcloud: no network, no account.
set -uo pipefail
cd "$(dirname "$0")/.."
T="$(mktemp -d)"; trap 'kill "$SRV" 2>/dev/null; rm -rf "$T"' EXIT
printf '#!/bin/sh\necho fake-token\n' > "$T/gcloud"; chmod +x "$T/gcloud"
cat > "$T/server.py" <<'PY'
import http.server, sys
T = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        codes = open(T + "/codes").read().split()
        code = int(codes.pop(0)) if codes else 200
        open(T + "/codes", "w").write(" ".join(codes))
        open(T + "/hits", "a").write("x")
        if code == 0: return  # code 0: hang up without an answer
        self.send_response(code); self.end_headers()
        if code == 200: self.wfile.write(b'{"timeSeries":[{"points":[{"value":{"doubleValue":3312}}]}]}')
    def log_message(self, *a): pass
s = http.server.HTTPServer(("127.0.0.1", 0), H)
open(T + "/port", "w").write(str(s.server_port)); s.serve_forever()
PY
python3 "$T/server.py" "$T" & SRV=$!
for _ in $(seq 50); do [ -s "$T/port" ] && break; sleep 0.1; done
fails=0
run() { # name, server codes, expected start of the line, expected requests
  echo "$2" > "$T/codes"; : > "$T/hits"
  out="$(PATH="$T:$PATH" GPU_CHECK_API="http://127.0.0.1:$(cat "$T/port")" python3 scripts/gpu-warm-check.py p svc 3)"
  hits="$(wc -c < "$T/hits" | tr -d ' ')"
  case "$out" in "$3"*) ok=1 ;; *) ok=0 ;; esac
  if [ "$ok" = 1 ] && [ "$hits" = "$4" ]; then echo "ok   $1"; else echo "FAIL $1: $out ($hits requests)"; fails=$((fails+1)); fi
}
run "one 503, then an answer"        "503 200"     "GPU_SERVICE_OK: svc billed 0.92h" 2
run "429 twice, then an answer"      "429 429 200" "GPU_SERVICE_OK: svc billed 0.92h" 3
run "a dropped connection, then an answer" "0 200"  "GPU_SERVICE_OK: svc billed 0.92h" 2
run "a lasting 500 is not clean"     "500 500 500" "GPU_CHECK_FAILED: svc query error (HTTP 500)" 3
run "a 403 is reported at once"      "403 200"     "GPU_CHECK_FAILED: svc query error (HTTP 403)" 1
[ "$fails" -eq 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
