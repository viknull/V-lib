/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        background: 'var(--background)',
        foreground: 'var(--foreground)',
      },
    },
  },
  plugins: [require('@tailwindcss/typography'), require('daisyui')],
  daisyui: {
    themes: [
      'light',
      'dark',
      {
        sepia: {
          'primary': '#8b6914',
          'primary-content': '#ffffff',
          'secondary': '#6b5c3e',
          'secondary-content': '#ffffff',
          'accent': '#7a6a4f',
          'accent-content': '#ffffff',
          'neutral': '#5c4a32',
          'neutral-content': '#f0e6d2',
          'base-100': '#f8f1e3',
          'base-200': '#efe5d0',
          'base-300': '#e2d5bc',
          'base-content': '#4a3728',
          'info': '#2e8bc9',
          'info-content': '#ffffff',
          'success': '#5a8a3c',
          'success-content': '#ffffff',
          'warning': '#c48a1a',
          'warning-content': '#ffffff',
          'error': '#b84233',
          'error-content': '#ffffff',
        },
      },
    ],
  },
};
