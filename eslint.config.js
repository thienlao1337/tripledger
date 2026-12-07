// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

/** Modules that only the data layer (core/db, core/sync, features/<x>/data) may import. */
const PERSISTENCE_MODULES = [
  { name: 'expo-sqlite', message: 'UI must not touch SQLite. Go through a feature hook.' },
  { name: 'drizzle-orm', message: 'UI must not build queries. Go through a feature hook.' },
];
const PERSISTENCE_PATTERNS = [
  { group: ['drizzle-orm/*'], message: 'UI must not build queries. Go through a feature hook.' },
  {
    group: ['@/core/db/client', '@/core/db/schema', '@/core/db/migrations/*', '@/features/*/data/*'],
    message: 'UI layers depend on feature hooks, never on the database or repositories directly.',
  },
];

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'src/core/db/migrations/*'],
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  {
    // Architectural boundary: presentation code is decoupled from persistence & sync internals.
    files: ['src/app/**', 'src/shared/ui/**', 'src/features/*/ui/**'],
    rules: {
      'no-restricted-imports': ['error', { paths: PERSISTENCE_MODULES, patterns: PERSISTENCE_PATTERNS }],
    },
  },
  {
    // The domain layer is pure TypeScript: no React, no React Native, no I/O.
    files: ['src/features/*/domain/**', 'src/features/settlements/simplifyDebts.ts', 'src/shared/lib/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // `@/core/db/enums` is dependency-free: the shared vocabulary of DB, Zod and UI.
              // (gitignore semantics: a parent folder must be re-included before a file inside it.)
              group: [
                'react',
                'react-native',
                'expo-*',
                'drizzle-orm',
                'drizzle-orm/*',
                '@/core/*',
                '!@/core/db',
                '@/core/db/*',
                '!@/core/db/enums',
              ],
              message: 'Domain code must be pure TypeScript so it is trivially unit-testable.',
            },
          ],
        },
      ],
    },
  },
]);
