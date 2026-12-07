// Loads and applies tail-editor-theme/0.1 themes and appearance overrides onto :root CSS variables.
import { reactive } from 'vue';
import bundledTheme from '../themes/my-website/theme.json';

export type AppearanceMode = 'system' | 'light' | 'dark';

export interface ThemeVariant {
  ink: string;
  paper: string;
  chrome: string;
  line: string;
  borderControl: string;
  accent: string;
  onAccent: string;
  danger: string;
}

export interface ThemeTypography {
  sans?: string;
  mono?: string;
  fontSize?: string;
  lineHeight?: string;
  measure?: string;
}

export interface TailEditorTheme {
  schema: 'tail-editor-theme/0.1';
  id: string;
  name: string;
  author?: string;
  variants: {
    light: ThemeVariant;
    dark: ThemeVariant;
  };
  typography?: ThemeTypography;
}

const CUSTOM_THEME_KEY = 'tail-editor-theme-custom';
const APPEARANCE_KEY = 'tail-editor-appearance';

export const BUNDLED_THEME = bundledTheme as TailEditorTheme;

export const themeState = reactive<{
  theme: TailEditorTheme;
  appearance: AppearanceMode;
  resolved: 'light' | 'dark';
  isCustom: boolean;
}>({
  theme: BUNDLED_THEME,
  appearance: 'system',
  resolved: 'light',
  isCustom: false,
});

function validateTheme(candidate: unknown): TailEditorTheme {
  const obj = candidate as Partial<TailEditorTheme> | null;
  if (!obj || typeof obj !== 'object') throw new Error('Theme must be a JSON object');
  if (obj.schema !== 'tail-editor-theme/0.1') {
    throw new Error('Unsupported theme schema (expected "tail-editor-theme/0.1")');
  }
  const requiredKeys: (keyof ThemeVariant)[] = [
    'ink',
    'paper',
    'chrome',
    'line',
    'borderControl',
    'accent',
    'onAccent',
    'danger',
  ];
  for (const mode of ['light', 'dark'] as const) {
    const variant = obj.variants?.[mode];
    if (!variant || typeof variant !== 'object') {
      throw new Error(`Theme is missing variants.${mode}`);
    }
    for (const key of requiredKeys) {
      if (typeof variant[key] !== 'string' || !variant[key].trim()) {
        throw new Error(`Theme variants.${mode}.${key} must be a non-empty string`);
      }
    }
  }
  return {
    schema: 'tail-editor-theme/0.1',
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : 'custom-theme',
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Custom Theme',
    author: typeof obj.author === 'string' ? obj.author : undefined,
    variants: obj.variants as TailEditorTheme['variants'],
    typography: obj.typography,
  };
}

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false;
}

export function resolveAppearance(mode: AppearanceMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  return systemPrefersDark() ? 'dark' : 'light';
}

export function applyTheme(theme: TailEditorTheme = themeState.theme, appearance: AppearanceMode = themeState.appearance) {
  const mode = resolveAppearance(appearance);
  themeState.theme = theme;
  themeState.appearance = appearance;
  themeState.resolved = mode;
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  const v = theme.variants[mode];
  root.setProperty('--ink', v.ink);
  root.setProperty('--paper', v.paper);
  root.setProperty('--chrome', v.chrome);
  root.setProperty('--line', v.line);
  root.setProperty('--border-control', v.borderControl);
  root.setProperty('--accent', v.accent);
  root.setProperty('--on-accent', v.onAccent);
  root.setProperty('--danger', v.danger);
  root.setProperty('color-scheme', mode);
  if (theme.typography?.sans) root.setProperty('--font-sans', theme.typography.sans);
  if (theme.typography?.mono) root.setProperty('--font-mono', theme.typography.mono);
  if (theme.typography?.fontSize) root.setProperty('--font-size', theme.typography.fontSize);
  if (theme.typography?.lineHeight) root.setProperty('--line-height', theme.typography.lineHeight);
  if (theme.typography?.measure) root.setProperty('--measure', theme.typography.measure);
}

export function setAppearance(mode: AppearanceMode) {
  try {
    localStorage.setItem(APPEARANCE_KEY, mode);
  } catch {
    // Ignore storage quota or SSR errors.
  }
  applyTheme(themeState.theme, mode);
}

export function loadCustomThemeJson(raw: string): TailEditorTheme {
  const parsed = validateTheme(JSON.parse(raw));
  themeState.isCustom = true;
  try {
    localStorage.setItem(CUSTOM_THEME_KEY, JSON.stringify(parsed));
  } catch {
    // Ignore storage errors.
  }
  applyTheme(parsed, themeState.appearance);
  return parsed;
}

export function resetCustomTheme() {
  themeState.isCustom = false;
  try {
    localStorage.removeItem(CUSTOM_THEME_KEY);
  } catch {
    // Ignore storage errors.
  }
  applyTheme(BUNDLED_THEME, themeState.appearance);
}

let mediaAttached = false;

export function initTheme(preferredAppearance?: AppearanceMode) {
  let storedAppearance: AppearanceMode = preferredAppearance || 'system';
  if (!preferredAppearance) {
    try {
      const saved = localStorage.getItem(APPEARANCE_KEY);
      if (saved === 'light' || saved === 'dark' || saved === 'system') storedAppearance = saved;
    } catch {
      // Ignore storage access failures.
    }
  }
  let activeTheme = BUNDLED_THEME;
  let custom = false;
  try {
    const raw = localStorage.getItem(CUSTOM_THEME_KEY);
    if (raw) {
      activeTheme = validateTheme(JSON.parse(raw));
      custom = true;
    }
  } catch {
    // Ignore malformed saved theme and fall back to bundled default.
  }
  themeState.isCustom = custom;
  applyTheme(activeTheme, storedAppearance);
  if (!mediaAttached && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    mediaAttached = true;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener?.('change', () => {
      if (themeState.appearance === 'system') applyTheme(themeState.theme, 'system');
    });
  }
}
