// Two static web builds; everything else (dev server, native builds) uses app.json as is.
// - WEB_BUILD=pages:  the GitHub Pages demo, served under /tripledger
// - WEB_BUILD=server: served by the sync server at its root (npm run export:web)
module.exports = ({ config }) => {
  const target = process.env.WEB_BUILD;
  if (!target) return config;
  return {
    ...config,
    web: { ...config.web, output: 'single' },
    experiments: { ...config.experiments, ...(target === 'pages' ? { baseUrl: '/tripledger' } : {}) },
  };
};
