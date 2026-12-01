import { useEffect, useState } from 'react';
import { Chart } from 'chart.js';

/**
 * Theme handling.
 *
 * 'system' follows the device setting (iOS/macOS/Android Light/Dark, including
 * automatic sunset switching). 'light' and 'dark' override it. The choice is
 * saved per device in localStorage.
 *
 * index.html runs the same logic inline before the page paints, so the
 * correct theme is there on the very first frame (no white flash).
 */

export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'rygrove-theme';
const THEME_COLORS = { light: '#ffffff', dark: '#1a2029' };
const media = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

export function getThemePreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // storage unavailable (private mode etc.) — fall back to system
  }
  return 'system';
}

export function resolveTheme(pref: ThemePreference = getThemePreference()): 'light' | 'dark' {
  if (pref === 'system') return media.matches ? 'dark' : 'light';
  return pref;
}

function applyChartColors(theme: 'light' | 'dark') {
  const dark = theme === 'dark';
  Chart.defaults.color = dark ? '#b3bac4' : '#4b5563';
  Chart.defaults.borderColor = dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.1)';
  Object.values(Chart.instances).forEach((chart) => chart.update());
}

export function applyTheme() {
  const theme = resolveTheme();
  const root = document.documentElement;
  root.classList.toggle('dark', theme === 'dark');
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', THEME_COLORS[theme]);
  applyChartColors(theme);
  listeners.forEach((fn) => fn());
}

export function setThemePreference(pref: ThemePreference) {
  try {
    if (pref === 'system') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // ignore
  }
  applyTheme();
}

// Follow the device setting live (e.g. iOS auto-switch at sunset).
media.addEventListener('change', () => {
  if (getThemePreference() === 'system') applyTheme();
});

// Keep multiple tabs in sync.
window.addEventListener('storage', (e) => {
  if (e.key === STORAGE_KEY) applyTheme();
});

applyTheme();

export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>(getThemePreference);
  const [resolved, setResolved] = useState(resolveTheme);

  useEffect(() => {
    const update = () => {
      setPreference(getThemePreference());
      setResolved(resolveTheme());
    };
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);

  return { preference, resolved, setPreference: setThemePreference };
}
