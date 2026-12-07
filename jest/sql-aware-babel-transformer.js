/**
 * babel-jest wrapper that makes the transform cache aware of inlined `.sql` files.
 *
 * babel-plugin-inline-import replaces `import m0000 from './0000_init.sql'` with the
 * file's contents at transform time, but Jest's cache key only covers the importing
 * module. Editing a .sql file would otherwise keep serving the stale SQL to tests.
 * Here the contents of every imported .sql file are folded into the cache key.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SQL_IMPORT = /from\s+['"]([^'"]+\.sql)['"]/g;

function withSqlDependencies(baseKey, sourceText, sourcePath) {
  const sqlFiles = [...sourceText.matchAll(SQL_IMPORT)].map((m) => path.resolve(path.dirname(sourcePath), m[1]));
  if (sqlFiles.length === 0) return baseKey;
  const hash = crypto.createHash('sha1').update(baseKey);
  for (const file of sqlFiles) hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

module.exports = {
  createTransformer(options) {
    // Delegate to the exact babel-jest build and options jest-expo is configured with.
    const { babelJestPath, ...babelOptions } = options;
    const babelJest = require(babelJestPath);
    const base = (babelJest.default ?? babelJest).createTransformer(babelOptions);
    return {
      ...base,
      getCacheKey(sourceText, sourcePath, transformOptions) {
        return withSqlDependencies(base.getCacheKey(sourceText, sourcePath, transformOptions), sourceText, sourcePath);
      },
    };
  },
};
