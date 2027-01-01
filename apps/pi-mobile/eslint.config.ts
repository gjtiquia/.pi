import { defineConfig } from 'eslint/config';
import ts from 'typescript-eslint';

export default defineConfig(
  { ignores: ['android/**', 'ios/**', 'dist/**', '.expo/**', 'modules/**/android/**'] },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parser: ts.parser, parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    plugins: { '@typescript-eslint': ts.plugin },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-restricted-imports': ['error', { patterns: [
        { group: ['**/*.test', '**/*.test.*', '**/tests/*'], message: 'Move shared behavior out of test code.' },
      ] }],
    },
  },
  {
    files: ['src/features/{conversation,home,markdown,share}/**/*.{ts,tsx}'],
    ignores: ['**/*.test.ts'],
    rules: {
      // A screen should never need an account token to open a conversation, even offline.
      'no-restricted-imports': ['error', { patterns: [
        { group: ['**/mattermost', '**/mattermost/**', '**/accounts', '**/storage', '**/storage/**',
          '**/*.test', '**/*.test.*', '**/tests/*', 'expo-secure-store', 'expo-sqlite', 'expo/fetch'],
          message: 'Use the workspace operation instead. Keep credentials and sync out of rendering.' },
      ] }],
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Route requests through the workspace transport.' }],
    },
  },
  { files: ['**/*.test.ts', '**/tests/**'], rules: { 'no-restricted-imports': 'off' } },
);
