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
        ink: '#f7f8f4',
        muted: '#bac3bd',
        line: { DEFAULT: '#353d38', strong: '#454e48' },
        panel: '#222725',
        fill: { DEFAULT: '#2b312e', 2: '#262b29' },
        ok: { DEFAULT: '#afe6ca', bg: '#253d32', ink: '#afe6ca' },
        /** `solid` is the fill for a destructive button; DEFAULT is a text/stroke colour on dark. */
        bad: { DEFAULT: '#ffc2c6', bg: '#492a2d', ink: '#ffc2c6', solid: '#c4362b' },
        warn: { DEFAULT: '#ffda93', bg: '#45331c' },
        canvas: '#161a19',
        /** Behind a camera feed, and anywhere that must read as "no light". */
        shade: '#101311',
        /** The primary action. Green is kept for the verdict alone. */
        brass: { DEFAULT: '#b3c3ff', ink: '#152353' },
      },
      borderRadius: { token: '14px' },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'sans-serif'],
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
