// Builds the web app that the sync server serves next to its API: `npm run export:web` → dist/.
import { execFileSync } from 'node:child_process';

execFileSync('npx', ['expo', 'export', '--platform', 'web', '--clear'], {
  stdio: 'inherit',
  env: { ...process.env, WEB_BUILD: 'server', EXPO_PUBLIC_API_URL: 'same-origin' },
});
