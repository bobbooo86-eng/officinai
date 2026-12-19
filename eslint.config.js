import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  // mobile/ è un progetto Expo separato (ha le sue regole) e
  // supabase/functions gira su Deno: si controllano a parte.
  globalIgnores(['dist', 'mobile', 'supabase/functions']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    rules: {
      // Riguarda solo il ricaricamento rapido in sviluppo, non l'app.
      'react-refresh/only-export-components': 'warn',
      // Restano alcuni any su API del browser senza tipi (riconoscimento
      // vocale, Bluetooth, Stripe.js): segnalati ma non bloccanti.
      '@typescript-eslint/no-explicit-any': 'warn',
      // Regole pensate per il React Compiler, che l'app non usa: il
      // caricamento dati negli effect (setLoading(true) ecc.) è voluto.
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
    },
  },
])
