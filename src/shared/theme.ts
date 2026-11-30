import type { ThemeMode } from './types';

export function applyTheme(theme?: ThemeMode): void {
  const mode = theme ?? 'system';
  if (mode === 'system') {
    document.documentElement.removeAttribute('data-theme');
  } else {
    document.documentElement.setAttribute('data-theme', mode);
  }
}
