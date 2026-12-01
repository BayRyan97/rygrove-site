import defaultColors from 'tailwindcss/colors';
import plugin from 'tailwindcss/plugin';

/*
 * Dark mode
 * ---------
 * Every Tailwind color (gray, blue, red, …) points at a CSS variable instead of
 * a fixed hex value. Light mode uses Tailwind's normal palette; when <html> has
 * the `dark` class the variables switch to a dark-friendly version of the same
 * scale (light tints like blue-50 become dark tints, dark text like gray-900
 * becomes light text). That way the existing classes across the app work in
 * both themes without adding `dark:` to every element.
 *
 * `surface` is the card/panel color (white in light mode). Use `bg-surface`
 * where you'd normally write `bg-white`. `white` and `black` are unchanged, so
 * `text-white` on buttons stays white.
 *
 * The theme class is set by the inline script in index.html (before first
 * paint, so there's no white flash) and by src/lib/theme.ts.
 */

const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];
const FAMILIES = [
  'gray', 'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal',
  'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose',
];

// Dark-mode panel color, also used to mute the dark tints below.
const SURFACE_DARK = '#1a2029';

const hexToRgb = (hex) => {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const mix = (a, b, weightOfB) => {
  const [ra, ga, ba] = hexToRgb(a);
  const [rb, gb, bb] = hexToRgb(b);
  return [ra, ga, ba].map((v, i) => Math.round(v + ([rb, gb, bb][i] - v) * weightOfB));
};
const channels = (rgb) => rgb.join(' ');

// Hand-tuned neutral scale for dark mode (backgrounds low, text high).
const GRAY_DARK = {
  50: '#222a35', // subtle fills / hover rows
  100: '#29323e',
  200: '#343e4b', // borders, dividers
  300: '#475263', // input borders
  400: '#7d8796', // faint text, icons
  500: '#9aa3b0', // secondary text
  600: '#b3bac4',
  700: '#c9ced6', // body text
  800: '#dde1e6',
  900: '#eef0f3', // headings
  950: '#f7f8fa',
};

// For colored families: flip the light tints to dark tints and the dark text
// shades to lighter ones. 400/500 stay put so buttons and icons keep their hue.
const darkShade = (family, shade) => {
  const c = defaultColors[family];
  switch (shade) {
    case '50': return mix(c['950'], SURFACE_DARK, 0.55);
    case '100': return mix(c['900'], SURFACE_DARK, 0.45);
    case '200': return mix(c['800'], SURFACE_DARK, 0.3);
    case '300': return mix(c['700'], SURFACE_DARK, 0.15);
    case '400': return hexToRgb(c['400']);
    case '500': return hexToRgb(c['500']);
    case '600': return hexToRgb(c['500']);
    case '700': return hexToRgb(c['400']);
    case '800': return hexToRgb(c['300']);
    case '900': return hexToRgb(c['200']);
    case '950': return hexToRgb(c['100']);
    default: return hexToRgb(c[shade]);
  }
};

const lightVars = { '--color-surface': '255 255 255', '--color-page': '255 255 255' };
const darkVars = {
  '--color-surface': channels(hexToRgb(SURFACE_DARK)),
  '--color-page': channels(hexToRgb('#0f141c')),
};
const colors = {
  transparent: 'transparent',
  current: 'currentColor',
  inherit: 'inherit',
  white: '#ffffff',
  black: '#000000',
  surface: 'rgb(var(--color-surface) / <alpha-value>)',
  page: 'rgb(var(--color-page) / <alpha-value>)',
};

for (const family of FAMILIES) {
  colors[family] = {};
  for (const shade of SHADES) {
    const name = `--color-${family}-${shade}`;
    colors[family][shade] = `rgb(var(${name}) / <alpha-value>)`;
    lightVars[name] = channels(hexToRgb(defaultColors[family][shade]));
    darkVars[name] = channels(
      family === 'gray' ? hexToRgb(GRAY_DARK[shade]) : darkShade(family, shade),
    );
  }
}

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    colors,
    extend: {},
  },
  plugins: [
    plugin(({ addBase }) => {
      addBase({
        ':root': { ...lightVars, colorScheme: 'light' },
        ':root.dark': { ...darkVars, colorScheme: 'dark' },
      });
    }),
  ],
};
