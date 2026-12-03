// P1738 Part 0 only: the build of the site that the two proof apps load from the test host.
// It is the site's own config plus one thing: a visible build marker, so criterion 4 can tell
// version A from version B on the phone. Production never uses this file (vercel.json builds
// with the default config). Run from the repo root:
//   P1738_MARKER=A npx --no-install vite build --mode test --config android/proof/vite.proof.config.ts --outDir <dir>
import { mergeConfig, type Plugin } from 'vite';
import base from '../../vite.config';

const marker = process.env.P1738_MARKER;
if (!marker || !/^[A-Z]$/.test(marker)) {
  throw new Error('P1738_MARKER must be one capital letter (the proof build being made, e.g. A or B)');
}

const markerPlugin: Plugin = {
  name: 'p1738-proof-marker',
  transformIndexHtml(html) {
    // Inline style only: the CSP allows 'unsafe-inline' styles and no script is added.
    const tag =
      `<div id="p1738-proof-marker" style="position:fixed;bottom:4px;left:4px;z-index:2147483647;` +
      `background:#b00020;color:#fff;font:600 12px/1.4 system-ui;padding:2px 6px;border-radius:4px;` +
      `pointer-events:none">proof build ${marker}</div>`;
    return html.replace('</body>', `${tag}</body>`);
  },
};

// Criterion 1 only: puts P1688's development call page in the proof build with its 2-minute hidden
// limit off, and logs page visibility (plus a 10 s tick, which shows a frozen page as a gap) to
// localStorage key p1738_vis. The sources are not edited; a source that no longer matches stops the build.
const CALL_SWAPS: Record<string, [string, string]> = {
  '/src/app/tree/tree-routes.tsx': ['{import.meta.env.DEV && <Route path="/tree/calls"', '{<Route path="/tree/calls"'],
  '/src/app/tree/calls/CallProofPage.tsx': ['useCall({ signedIn: !!user, forceRelay: relay })', 'useCall({ signedIn: !!user, forceRelay: relay, hiddenMaxMs: null })'],
  '/src/App.tsx': ['{import.meta.env.DEV && treeRoutes(LazyRoute)}', '{treeRoutes(LazyRoute)}'],
};
const swapped = new Set<string>();
const callPagePlugin: Plugin = {
  name: 'p1738-proof-call-page',
  enforce: 'pre',
  transform(code, id) {
    const key = Object.keys(CALL_SWAPS).find((k) => id.split('?')[0].endsWith(k));
    if (!key) return null;
    const [from, to] = CALL_SWAPS[key];
    if (code.split(from).length !== 2) throw new Error(`p1738 proof: ${key} no longer matches`);
    swapped.add(key);
    return code.replace(from, to);
  },
  buildEnd(error) {
    if (!error && swapped.size !== Object.keys(CALL_SWAPS).length) throw new Error('p1738 proof: the call page was not included');
  },
  transformIndexHtml(html) {
    const script =
      `<script>(function(){function w(k){try{var a=JSON.parse(localStorage.getItem('p1738_vis')||'[]');` +
      `a.push([new Date().toISOString(),k,document.visibilityState]);localStorage.setItem('p1738_vis',JSON.stringify(a.slice(-500)))}catch(e){}}` +
      `if(location.pathname==='/tree/calls'){w('load');document.addEventListener('visibilitychange',function(){w('change')});setInterval(function(){w('tick')},10000)}})()</script>`;
    return html.replace('</body>', `${script}</body>`);
  },
};

export default mergeConfig(base, { plugins: [markerPlugin, callPagePlugin] });
