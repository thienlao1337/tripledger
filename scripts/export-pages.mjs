// Builds the static web demo for GitHub Pages: `npm run export:pages` → dist/.
//
// expo-sqlite runs SQLite as WebAssembly in a worker and needs SharedArrayBuffer, which browsers
// only allow on cross-origin-isolated pages (COOP/COEP headers). GitHub Pages can't send headers,
// so coi-serviceworker adds them from a service worker: the first visit reloads once, after that
// the page is isolated.
import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const BASE_URL = '/tripledger';
const require = createRequire(import.meta.url);

execFileSync('npx', ['expo', 'export', '--platform', 'web', '--clear'], {
  stdio: 'inherit',
  env: { ...process.env, WEB_BUILD: 'pages' },
});

copyFileSync(require.resolve('coi-serviceworker/coi-serviceworker.min.js'), 'dist/coi-serviceworker.js');

// The worker must load before the app bundle, so it goes first in <head>.
const indexPath = 'dist/index.html';
const html = readFileSync(indexPath, 'utf8');
if (!html.includes('coi-serviceworker.js')) {
  writeFileSync(indexPath, html.replace('<head>', `<head><script src="${BASE_URL}/coi-serviceworker.js"></script>`));
}

// Pages serves 404.html for unknown paths, so deep links like /tripledger/trips/<id> open the app.
copyFileSync(indexPath, 'dist/404.html');
// Keep the _expo folder: without this file Pages would run Jekyll, which skips underscore paths.
writeFileSync('dist/.nojekyll', '');
console.log('GitHub Pages build ready in dist/');
