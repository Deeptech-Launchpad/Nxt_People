/* AltiusNxt brand indigo (the logo wordmark, #100838) as the app accent.
 * Tailwind's `blue` is remapped to the same scale as `brand`, because the app
 * uses blue-* classes (~2,000 of them) as its accent colour — remapping here
 * recolours every button, tab and link in one place. The logo's lime
 * (#b2cd3a) and cyan (#33c2ea) are highlights, not the primary. */
const accent = {
  50:  '#f4f4f8',
  100: '#e8e7f0',
  200: '#cfcde0',
  300: '#a9a5c4',
  400: '#7a74a0',
  500: '#4f4880',
  600: '#2a2260',   // AltiusNxt navy — primary (green #2f8f4e is kept for the main action + success)
  700: '#1f184d',
  800: '#17113d',
  900: '#120d31',
  950: '#0b0820',
};

/* Neutrals tinted toward the navy, so grey text and borders belong to the
 * same family as the brand instead of Tailwind's blue-grey. */
const ink = {
  50:  '#f7f7fa',
  100: '#f1f1f5',
  200: '#e6e6ee',
  300: '#d2d1dd',
  400: '#9d9cad',
  500: '#6e6d80',
  600: '#4c4b5f',
  700: '#34324b',
  800: '#211d44',
  900: '#17113d',
  950: '#0e0a26',
};
/* The one green — success and the main positive action. */
const leaf = {
  50:  '#eef8f1',
  100: '#d9efe0',
  200: '#b5dfc2',
  300: '#86c89c',
  400: '#56ad74',
  500: '#3a9a5b',
  600: '#2f8f4e',
  700: '#257540',
  800: '#1f5d35',
  900: '#1a4c2d',
  950: '#0c2a17',
};
/* Errors: a warm red that sits well beside the navy. */
const alert = {
  50:  '#fdf2f2',
  100: '#fbe3e3',
  200: '#f6c6c6',
  300: '#ee9d9d',
  400: '#e46c6c',
  500: '#d64545',
  600: '#c43b3b',
  700: '#a32f2f',
  800: '#852929',
  900: '#6e2626',
  950: '#3c1010',
};

export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans:    ['DM Sans', 'Inter', 'sans-serif'],
        display: ['DM Sans', 'Inter', 'sans-serif'],
        mono:    ['JetBrains Mono', 'Fira Code', 'monospace'],
      },
      colors: {
        brand: accent,
        blue:  accent,
        indigo: accent,
        violet: accent,
        purple: accent,
        slate: ink,
        gray: ink,
        emerald: leaf,
        green: leaf,
        rose: alert,
        red: alert,
        /* Header navy */
        navy: {
          900: '#110b30',
          800: '#17113d',
          700: '#221a52',
          600: '#30276a',
        },
      },
      boxShadow: {
        'card': '0 1px 2px rgba(16,24,40,0.04), 0 1px 3px rgba(16,24,40,0.06)',
        'card-hover': '0 6px 16px rgba(16,24,40,0.08)',
        'topbar': '0 1px 4px rgba(0,0,0,0.12)',
      },
    }
  },
  plugins: []
}
