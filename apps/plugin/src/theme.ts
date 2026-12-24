import { THEME_COLORS, themeColor, type DocumentPayload } from './protocol';

/** The host's colours. Without them the frame follows the system, with the values in frame.css. */
export function applyTheme(theme: DocumentPayload['theme']): void {
  const { style } = document.documentElement;
  style.colorScheme = theme?.scheme ?? '';
  for (const name of THEME_COLORS) {
    const color = themeColor(theme?.colors[name]);
    if (color) style.setProperty(`--${name}`, color);
    else style.removeProperty(`--${name}`);
  }
}
