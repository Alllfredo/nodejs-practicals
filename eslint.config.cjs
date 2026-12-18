const parser = require('@typescript-eslint/parser');
module.exports = [
  { ignores: ['dist/**', 'node_modules/**', 'data/**'] },
  {
    files: ['**/*.ts'],
    languageOptions: { parser },
    rules: { 'no-debugger': 'error', 'no-constant-condition': 'error' },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', ecmaVersion: 'latest' },
    rules: { 'no-debugger': 'error' },
  },
];
