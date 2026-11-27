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

export default mergeConfig(base, { plugins: [markerPlugin] });
