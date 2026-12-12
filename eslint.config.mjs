import { fixupConfigRules } from '@eslint/compat'
import { defineConfig, globalIgnores } from 'eslint/config'
import coreWebVitals from 'eslint-config-next/core-web-vitals'
import typescript from 'eslint-config-next/typescript'
import unusedImports from 'eslint-plugin-unused-imports'

export default defineConfig([
  // ⚠ eslint-plugin-import 2.32 calls `sourceCode.getTokenOrCommentAfter`, which ESLint 10
  // removed, so `import/order` crashes on its first report. `fixupConfigRules` restores the
  // removed APIs. Drop it once eslint-plugin-import, eslint-plugin-react and
  // eslint-plugin-jsx-a11y all declare ESLint 10 support.
  // These configs register `import` and `react-hooks` themselves, so no block below may
  // register its own copy: ESLint refuses a second plugin object under one name.
  ...fixupConfigRules([...coreWebVitals, ...typescript]),

  // Global rules
  {
    plugins: {
      'unused-imports': unusedImports,
    },
    rules: {
      // Console warnings (good for production code)
      'no-console': 'warn',

      // Zod ships a parser for most of what a `.refine` predicate spells, and
      // `z.toJSONSchema` drops a refinement silently, so one inside a `jsonField`
      // schema never runs on a save. ⚠ Flat config replaces a rule's options per
      // block: a later block listing this rule must carry this selector too.
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.property.name=/^(refine|superRefine)$/]',
          // shortcut: only review enforces the reason after `--`; wire
          // `eslint-comments/require-description` once a bare disable lands.
          message:
            'Try a built-in Zod check first: .regex(), .min(), z.email(), z.url(), z.iso.date(). Keep .refine only behind an eslint-disable-next-line saying why none fits.',
        },
      ],

      // TypeScript rules
      '@typescript-eslint/ban-ts-comment': 'warn',
      '@typescript-eslint/no-empty-object-type': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          vars: 'all',
          args: 'after-used',
          ignoreRestSiblings: false,
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^(_|ignore)',
        },
      ],

      // Unused imports auto-removal
      'unused-imports/no-unused-imports': 'warn',

      // `eslint-config-next` registers jsx-a11y and enables six of its rules,
      // but not the two that catch a control built out of a `<div onClick>` —
      // the shape that left a meditation's frames mouse-only (#1221). A row
      // whose click is a mouse convenience beside a real control disables
      // these by name, narrowly, with the control it defers to.
      'jsx-a11y/click-events-have-key-events': 'error',
      'jsx-a11y/no-static-element-interactions': 'error',

      // Import ordering with alphabetization
      'import/order': [
        'warn',
        {
          groups: [
            'type',
            'builtin',
            'external',
            'internal',
            ['parent', 'sibling'],
            'index',
            'object',
          ],
          pathGroups: [
            {
              pattern: '@/**',
              group: 'internal',
              position: 'before',
            },
          ],
          'newlines-between': 'always',
          alphabetize: {
            order: 'asc',
            caseInsensitive: true,
          },
        },
      ],
    },
  },

  // Admin component overrides (Payload CMS admin UI)
  {
    files: ['src/components/admin/**/*.{ts,tsx}', 'src/app/(payload)/**/*.{ts,tsx}'],
    rules: {
      // Allow <img> tags in admin components (Payload CMS UI, not public pages)
      '@next/next/no-img-element': 'off',
    },
  },

  // Logger and migration overrides. This rule matches no files today: the
  // logger is now a folder, and migrations live under `src/migrations/`.
  // Update the globs below, or remove this block.
  {
    files: ['src/lib/logger.ts', 'migration/**/*.ts'],
    rules: {
      // Allow console calls in the logger and migration scripts.
      'no-console': 'off',
    },
  },

  // Seeds: turn off rules for external data scripts. They run only in
  // development, never in production.
  {
    files: ['seeds/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      'no-console': 'off',
    },
  },

  // Tests: allow console calls and `any`. These support debugging and never
  // run in production.
  {
    files: ['tests/**/*.{ts,tsx}'],
    rules: {
      'no-console': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },

  // React hooks: turn off two rules. Older code uses patterns that Next.js
  // 16's stricter rules now flag as noise.
  {
    rules: {
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/refs': 'off',
    },
  },

  globalIgnores([
    '.next/',
    '.wrangler/',
    '.open-next/',
    '.claude/',
    'node_modules/',
    'dist/',
    'build/',
    'coverage/',
    'src/migrations/',
    'scripts/',
    // Auto-generated files
    'src/payload-types.ts',
    'src/payload-generated-schema.ts',
    'src/app/(payload)/admin/importMap.js',
    'src/app/(payload)/api/graphql-playground/route.ts',
    'src/app/(payload)/layout.tsx',
    'src/app/(payload)/admin/\\[\\[...segments\\]\\]/not-found.tsx',
    'src/app/(payload)/admin/\\[\\[...segments\\]\\]/page.tsx',
    'src/app/(payload)/api/\\[...slug\\]/route.ts',
    'src/app/(payload)/api/graphql/route.ts',
    'worker-configuration.d.ts',
  ]),
])
