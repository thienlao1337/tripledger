// The GitHub Pages demo is a static single-page build served under /tripledger.
// Everything else (dev server, native builds) uses app.json as is.
module.exports = ({ config }) => {
  if (process.env.GITHUB_PAGES !== '1') return config;
  return {
    ...config,
    web: { ...config.web, output: 'single' },
    experiments: { ...config.experiments, baseUrl: '/tripledger' },
  };
};
