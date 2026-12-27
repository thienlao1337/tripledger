const nodePreset = require('jest-expo/node/jest-preset');
const iosPreset = require('jest-expo/ios/jest-preset');

const SCRIPT_PATTERN = '\\.[jt]sx?$';

/** Same babel-jest + options as the jest-expo preset, but with .sql-aware caching (migrations). */
function sqlAwareTransform(preset) {
  const [babelJestPath, babelOptions] = preset.transform[SCRIPT_PATTERN];
  return {
    ...preset.transform,
    [SCRIPT_PATTERN]: ['<rootDir>/jest/sql-aware-babel-transformer.js', { ...babelOptions, babelJestPath }],
  };
}

/**
 * Three layers of tests, one runner:
 * - `core`: pure domain logic + SQLite integration tests. Runs in Node against
 *   better-sqlite3 using the exact migrations shipped to devices.
 * - `ui`: component tests (jest-expo iOS preset + React Native Testing Library) that
 *   render real screens over the same real SQLite stack (see createTestServices).
 * - `server`: the sync server on PostgreSQL. In-process PGlite by default; a real server when
 *   TEST_DATABASE_URL is set (CI does, so locking is tested with real concurrency).
 *
 * @type {import('jest').Config}
 */
module.exports = {
  projects: [
    {
      displayName: 'core',
      preset: 'jest-expo/node',
      testMatch: ['<rootDir>/src/**/*.test.ts'],
      moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
      transform: sqlAwareTransform(nodePreset),
    },
    {
      displayName: 'ui',
      preset: 'jest-expo/ios',
      testMatch: ['<rootDir>/src/**/*.test.tsx'],
      moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
      setupFilesAfterEnv: ['<rootDir>/jest/ui-setup.js'],
      transform: sqlAwareTransform(iosPreset),
    },
    {
      displayName: 'server',
      preset: 'jest-expo/node',
      testMatch: ['<rootDir>/server/**/*.test.ts'],
      moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
      transform: sqlAwareTransform(nodePreset),
      // Hono ships ES modules only.
      transformIgnorePatterns: ['/node_modules/(?!(hono|@hono)/)'],
    },
  ],
};
