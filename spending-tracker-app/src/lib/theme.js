// Colours, spacing, and light/dark mode.
import { createContext, createElement, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const light = {
  scheme: 'light',
  bg: '#F5F6F8',
  card: '#FFFFFF',
  text: '#111827',
  muted: '#6B7280',
  faint: '#9CA3AF',
  border: '#E5E7EB',
  track: '#F3F4F6',
  pressed: '#F9FAFB',
  primary: '#2563EB',
  primarySoft: '#DBEAFE',
  onPrimary: '#FFFFFF',
  green: '#16A34A',
  greenSoft: '#DCFCE7',
  greenBorder: '#BBF7D0',
  greenText: '#166534',
  red: '#DC2626',
  redSoft: '#FEE2E2',
  amber: '#D97706',
  amberSoft: '#FEF3C7',
  amberBorder: '#FDE68A',
  amberText: '#92400E',
  tagBg: '#F3F4F6',
  tintAlpha: '1F', // how strong category colour backgrounds are
};

const dark = {
  scheme: 'dark',
  bg: '#0B0F14',
  card: '#161B22',
  text: '#F3F4F6',
  muted: '#9CA3AF',
  faint: '#6B7280',
  border: '#262D37',
  track: '#232A33',
  pressed: '#1C232C',
  primary: '#60A5FA',
  primarySoft: '#1B2F4A',
  onPrimary: '#0B0F14',
  green: '#4ADE80',
  greenSoft: '#12291B',
  greenBorder: '#1E4D2E',
  greenText: '#86EFAC',
  red: '#F87171',
  redSoft: '#3A1717',
  amber: '#FBBF24',
  amberSoft: '#2E2309',
  amberBorder: '#5C4511',
  amberText: '#FCD34D',
  tagBg: '#232A33',
  tintAlpha: '33',
};

// Extra backgrounds. Each one starts from light or dark and swaps the surface colours.
const midnight = { ...dark, bg: '#0A1022', card: '#111A33', border: '#1E2A4A', track: '#1A2440', pressed: '#16203D', text: '#EEF2FF', muted: '#A5B0CF', faint: '#6D7AA0', tagBg: '#1A2440' };
const black = { ...dark, bg: '#000000', card: '#0E0E10', border: '#1F1F23', track: '#18181B', pressed: '#141417', text: '#FAFAFA', muted: '#A1A1AA', faint: '#71717A', tagBg: '#18181B' };
const sand = { ...light, bg: '#F6F1E9', card: '#FFFCF6', border: '#E8DFD0', track: '#EFE7DA', pressed: '#F3ECE0', text: '#2B2118', muted: '#7A6A58', faint: '#A8977F', tagBg: '#EFE7DA' };
const mint = { ...light, bg: '#EEF6F1', card: '#FFFFFF', border: '#D5E7DC', track: '#E3F0E8', pressed: '#F2F8F4', text: '#11231A', muted: '#5E7468', faint: '#93A89B', tagBg: '#E3F0E8' };

export const palettes = { light, dark, midnight, black, sand, mint };

// What the Settings screen offers. "system" follows the phone's light/dark setting.
export const THEMES = [
  { key: 'system', label: 'Match phone', icon: '📱' },
  { key: 'light', label: 'Light', icon: '☀️' },
  { key: 'dark', label: 'Dark', icon: '🌙' },
  { key: 'midnight', label: 'Midnight', icon: '🌌' },
  { key: 'black', label: 'Black', icon: '🖤' },
  { key: 'sand', label: 'Sand', icon: '🏖️' },
  { key: 'mint', label: 'Mint', icon: '🌿' },
];

// Accent colour: buttons, links, selected tabs. null = the theme's own blue.
export const ACCENTS = ['#2563EB', '#7C3AED', '#DB2777', '#E11D48', '#EA580C', '#D97706', '#16A34A', '#0D9488', '#0891B2', '#475569'];

// Pick black or white text, whichever is easier to read on a colour.
function readableOn(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.4 ? '#111827' : '#FFFFFF';
}

function withAccent(base, accent) {
  if (!accent) return base;
  return { ...base, primary: accent, primarySoft: accent + (base.scheme === 'dark' ? '33' : '1F'), onPrimary: readableOn(accent) };
}

export const radius = { sm: 8, md: 12, lg: 16, pill: 999 };
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };

// Light tint of a category colour, for icon backgrounds ("#3B82F6" -> "#3B82F61F")
export const tint = (hex, colors) =>
  (hex && /^#[0-9a-f]{6}$/i.test(hex) ? hex + (colors?.tintAlpha || '1F') : colors?.border || '#E5E7EB');

export const CATEGORY_COLORS = [
  '#3B82F6', '#F97316', '#8B5CF6', '#EC4899', '#22C55E', '#EAB308',
  '#06B6D4', '#EF4444', '#14B8A6', '#A855F7', '#64748B', '#84CC16',
];

// Your categories in the order you set (drag to reorder in Settings).
export const ordered = cats => [...(cats || [])].sort((a, b) => ((a.sort_order ?? 0) - (b.sort_order ?? 0)) || (a.id - b.id));

// ---------- Theme (background + accent colour) ----------
// Both choices are remembered on the phone.

const THEME_KEY = 'appearance';
const ACCENT_KEY = 'accent';
const ThemeContext = createContext({ colors: light, mode: 'system', setMode: () => {}, accent: null, setAccent: () => {} });

export function ThemeProvider({ children }) {
  const system = useColorScheme(); // 'light' | 'dark' | null
  const [mode, setModeState] = useState('system');
  const [accent, setAccentState] = useState(null);

  useEffect(() => {
    AsyncStorage.multiGet([THEME_KEY, ACCENT_KEY]).then(pairs => {
      const saved = Object.fromEntries(pairs);
      if (saved[THEME_KEY] && (saved[THEME_KEY] === 'system' || palettes[saved[THEME_KEY]])) setModeState(saved[THEME_KEY]);
      if (saved[ACCENT_KEY] && /^#[0-9a-f]{6}$/i.test(saved[ACCENT_KEY])) setAccentState(saved[ACCENT_KEY]);
    }).catch(() => {});
  }, []);

  const setMode = m => { setModeState(m); AsyncStorage.setItem(THEME_KEY, m).catch(() => {}); };
  const setAccent = a => {
    setAccentState(a);
    (a ? AsyncStorage.setItem(ACCENT_KEY, a) : AsyncStorage.removeItem(ACCENT_KEY)).catch(() => {});
  };

  const paletteKey = mode === 'system' ? (system === 'dark' ? 'dark' : 'light') : mode;
  const value = useMemo(
    () => ({ colors: withAccent(palettes[paletteKey] || light, accent), mode, setMode, accent, setAccent }),
    [paletteKey, mode, accent],
  );
  return createElement(ThemeContext.Provider, { value }, children);
}

export const useTheme = () => useContext(ThemeContext);
export const useColors = () => useContext(ThemeContext).colors;

// Build a screen's styles from the current colours (rebuilt when you change theme).
export function useStyles(makeStyles) {
  const colors = useColors();
  return useMemo(() => makeStyles(colors), [colors, makeStyles]);
}
