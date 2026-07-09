import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

export default [
  {
    ignores: [
      '.next/**',
      'node_modules/**',
      'tmp/**',
      'data/**',
      'public/**',
      'foliate-js/**',
      'djvujs/**',
      'export-test-check/**',
      '*.js',
      '*.cjs',
      '*.mjs',
    ],
  },
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
      rules: {
        '@typescript-eslint/no-explicit-any': 'off',
        '@typescript-eslint/no-require-imports': 'off',
        '@typescript-eslint/ban-ts-comment': 'off',
        'react-hooks/immutability': 'warn',
        'react-hooks/preserve-manual-memoization': 'warn',
        'react-hooks/set-state-in-effect': 'warn',
        'prefer-const': 'warn',
      },
    },
  ];
