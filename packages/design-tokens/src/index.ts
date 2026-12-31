/**
 * OUR INTEL design tokens — semantic layer.
 *
 * Foundation tokens for the "Global Intelligence Minimalism" design language.
 * The full component/typography system lands in Prompt 02; this package is
 * the single source of truth so web, admin and Flutter share one palette.
 */
import tokensJson from './tokens.json';

export const tokens = tokensJson;

export type ThemeName = 'dark' | 'light';

export interface ThemeColors {
  bg: { primary: string; secondary: string; elevated: string };
  accent: { primary: string; secondary: string };
  text: { primary: string; secondary: string };
  border: { default: string };
  status: { success: string; warning: string; danger: string };
}

export function themeColors(theme: ThemeName): ThemeColors {
  return tokens.color[theme] as ThemeColors;
}
