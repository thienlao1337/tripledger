// Bundles the server with its dependencies into one file: `npm run server:build` → server/dist/main.mjs.
// The image then needs Node and nothing from the app's (much larger) node_modules.
import { build } from 'esbuild';

await build({
  entryPoints: ['server/src/main.ts'],
  outfile: 'server/dist/main.mjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  tsconfig: 'tsconfig.json', // resolves "@/…" to src/
  external: ['pg-native'],
  // CommonJS dependencies (pg, ws) call require(), which ESM output does not have.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'info',
});
