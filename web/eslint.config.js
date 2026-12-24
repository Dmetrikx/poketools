import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import { reactRefresh } from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'test-results', 'playwright-report', 'scripts/.cache'] },
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    rules: {
      // Card effects are generators whether or not they ask for anything.
      'require-yield': 'off',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    // No React in the simulator: its useAttack and useOnce aren't hooks.
    ignores: ['src/game/**'],
    extends: [reactRefresh.configs.vite()],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      // Not the plugin's recommended set: the rest of it is for the React
      // Compiler, which this app doesn't use.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    // Other projects use the simulator on its own (src/game/headless.ts), so
    // it depends on nothing but itself.
    files: ['src/game/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{
        regex: '^(@/(?!game/)|[^.@]|@[^/])',
        message: 'src/game must not import from the rest of the app or from packages.',
      }] }],
    },
  },
)
