import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

/** Una promessa dimenticata è un salvataggio che può non avvenire. */
const promises = {
  '@typescript-eslint/no-floating-promises': 'error',
  '@typescript-eslint/no-misused-promises': 'error',
  '@typescript-eslint/await-thenable': 'error',
};

/** Le regole che hanno bisogno dei tipi, con lo stesso progetto di `tsc`. */
const typed = (files, project) => ({
  files,
  languageOptions: {
    parserOptions: { project: [project], tsconfigRootDir: import.meta.dirname },
  },
  rules: promises,
});

export default tseslint.config(
  { ignores: ['dist/**', 'coverage/**', '.wrangler/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/client/public/sw.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ['src/client/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  typed(['src/**/*.{ts,tsx}'], './tsconfig.json'),
  typed(['{worker,tests,scripts}/**/*.ts'], './tsconfig.worker.json'),
);
