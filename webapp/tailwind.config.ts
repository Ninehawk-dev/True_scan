import type { Config } from 'tailwindcss';

// The app is dark throughout, so these are the same tokens in the same roles as
// truescan-spec.md §8, given the values the verdict screens already use. Changing
// them here changes every screen at once, which is the point: there is no second
// palette to keep in step.
//
// Roles, because two of them are easy to misread:
// - `canvas` is the page the app sits on; `panel` is a surface raised off it
//   (cards, the tab bar). A card is panel-on-canvas plus a `line` border.
// - `ink` is text. The deep ground behind a camera feed is `shade`, and the
//   primary action is `brass` — before, both of those borrowed `ink`, which
//   only worked while ink happened to be dark.
// ok = authentic, bad = counterfeit/alert: never use them decoratively.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#eaefec',
        muted: '#8c9a94',
        line: { DEFAULT: '#273330', strong: '#3a4a44' },
        panel: '#151d1a',
        fill: { DEFAULT: '#212b28', 2: '#1c2422' },
        ok: { DEFAULT: '#5fc594', bg: '#14271f', ink: '#8bd7b0' },
        /** `solid` is the fill for a destructive button; DEFAULT is a text/stroke colour on dark. */
        bad: { DEFAULT: '#f0867a', bg: '#2b1512', ink: '#f0867a', solid: '#c4362b' },
        warn: { DEFAULT: '#e9b45c', bg: '#2b2110' },
        canvas: '#0c110f',
        /** Behind a camera feed, and anywhere that must read as "no light". */
        shade: '#0a0e0d',
        /** The primary action. Green is kept for the verdict alone. */
        brass: { DEFAULT: '#d4ae6a', ink: '#16110a' },
      },
      borderRadius: { token: '14px' },
      fontFamily: {
        sans: ['system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'sans-serif'],
      },
      maxWidth: { app: '420px' },
      keyframes: {
        sweep: {
          '0%, 100%': { top: '8%' },
          '50%': { top: '90%' },
        },
      },
      animation: { sweep: 'sweep 2.2s ease-in-out infinite' },
    },
  },
  plugins: [],
} satisfies Config;
