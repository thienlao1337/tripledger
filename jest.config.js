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
 * Two layers of tests, one runner:
 * - `core`: pure domain logic + SQLite integration tests. Runs in Node against
 *   better-sqlite3 using the exact migrations shipped to devices.
 * - `ui`: component tests (jest-expo iOS preset + React Native Testing Library) that
 *   render real screens over the same real SQLite stack (see createTestServices).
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
  ],
};
