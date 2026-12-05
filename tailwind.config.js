/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./frontend/index.html', './frontend/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Plus Jakarta Sans Variable"',
          '"Noto Sans SC"',
          '"PingFang SC"',
          '"HarmonyOS Sans SC"',
          '"MiSans"',
          '"Segoe UI"',
          'sans-serif',
        ],
        mono: [
          '"JetBrains Mono Variable"',
          '"Noto Sans SC"',
          '"PingFang SC"',
          '"HarmonyOS Sans SC"',
          '"MiSans"',
          'monospace',
        ],
      },
      boxShadow: {
        soft: '0 4px 24px -4px rgba(15, 23, 42, 0.05), 0 1px 3px rgba(15, 23, 42, 0.03)',
        card: '0 2px 12px -2px rgba(15, 23, 42, 0.04)',
        float: '0 14px 38px -8px rgba(15, 23, 42, 0.18), 0 4px 12px -2px rgba(79, 70, 229, 0.12)',
      },
    },
  },
  plugins: [],
};
