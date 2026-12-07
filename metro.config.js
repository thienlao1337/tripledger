const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Drizzle migrations are bundled as .sql source files.
config.resolver.sourceExts.push('sql');

// expo-sqlite on web runs SQLite as WebAssembly in a worker, which needs SharedArrayBuffer:
// wasm as an asset, plus cross-origin isolation headers (https://docs.expo.dev/versions/latest/sdk/sqlite/#web-setup).
config.resolver.assetExts.push('wasm');
config.server.enhanceMiddleware = (middleware) => (req, res, next) => {
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  middleware(req, res, next);
};

module.exports = config;
