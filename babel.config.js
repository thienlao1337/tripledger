module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // Inlines Drizzle's generated .sql migration files as strings at build time.
    plugins: [['inline-import', { extensions: ['.sql'] }]],
  };
};
