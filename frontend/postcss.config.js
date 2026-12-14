import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

/* Global text scale. Most of the app sizes text with fixed px classes
 * (text-[13px] etc.), so changing the base font-size alone would not shrink
 * them. This rewrites every px/rem font-size in the built CSS — Tailwind's
 * generated classes included — by FONT_SCALE. 1 = original size.
 * The login page has its own tuned stylesheet and is left as it is. */
const FONT_SCALE = 0.9;
const EXCLUDE = /[\\/]Login\.css$/;

const scaleFontSize = () => ({
  postcssPlugin: 'scale-font-size',
  Declaration: {
    'font-size'(decl) {
      if (EXCLUDE.test(decl.source?.input?.file || '') || decl.__scaled) return;
      decl.value = decl.value.replace(/(\d*\.?\d+)(px|rem)\b/g,
        (_, n, unit) => `${+(parseFloat(n) * FONT_SCALE).toFixed(3)}${unit}`);
      decl.__scaled = true;
    },
  },
});
scaleFontSize.postcss = true;

export default { plugins: [tailwindcss, scaleFontSize(), autoprefixer] };
