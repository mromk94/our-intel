/**
 * OUR INTEL design tokens — semantic layer.
 *
 * Single source of truth for the "Global Intelligence Minimalism" design
 * language across web, admin and Flutter. Components must consume semantic
 * tokens (bg.accentSubtle, verification.verified…) — never raw literals.
 */
import tokensJson from './tokens.json';

export const tokens = tokensJson;

export type ThemeName = 'dark' | 'light';

export interface ThemeColors {
  bg: {
    primary: string;
    secondary: string;
    elevated: string;
    overlay: string;
    accentSubtle: string;
    successSubtle: string;
    warningSubtle: string;
    dangerSubtle: string;
    infoSubtle: string;
  };
  accent: {
    primary: string;
    primaryHover: string;
    primaryActive: string;
    secondary: string;
    secondaryHover: string;
  };
  text: {
    primary: string;
    secondary: string;
    tertiary: string;
    inverse: string;
    onAccent: string;
  };
  border: { default: string; subtle: string; strong: string; focus: string };
  status: { success: string; warning: string; danger: string; info: string; live: string };
  verification: {
    unverified: string;
    corroborated: string;
    verified: string;
    disputed: string;
    falseOrRetracted: string;
  };
  incident: {
    unknown: string;
    developing: string;
    active: string;
    resolved: string;
    closed: string;
  };
  category: Record<CategoryKey, string>;
}

export type CategoryKey =
  | 'elections'
  | 'security'
  | 'emergency'
  | 'weather'
  | 'infrastructure'
  | 'traffic'
  | 'public_activity'
  | 'government'
  | 'business'
  | 'community'
  | 'environment'
  | 'general';

export type VerificationStatusKey = keyof ThemeColors['verification'];
export type IncidentStatusKey = keyof ThemeColors['incident'];
export type StatusKey = keyof ThemeColors['status'];

export function themeColors(theme: ThemeName): ThemeColors {
  return tokens.color[theme] as ThemeColors;
}

/** Verification status → semantic color. Never use color alone (pair with icon/label). */
export function verificationColor(status: VerificationStatusKey, theme: ThemeName = 'dark'): string {
  return themeColors(theme).verification[status];
}

/** Incident status → semantic color (independent of verification). */
export function incidentColor(status: IncidentStatusKey, theme: ThemeName = 'dark'): string {
  return themeColors(theme).incident[status];
}

export function categoryColor(category: CategoryKey, theme: ThemeName = 'dark'): string {
  return themeColors(theme).category[category] ?? themeColors(theme).category.general;
}

export const motion = tokens.motion;
export const spacing = tokens.spacing;
export const radius = tokens.radius;
export const typography = tokens.typography;
export const elevation = tokens.elevation;
export const breakpoints = tokens.breakpoints;
export const zIndex = tokens.zIndex;
export const glass = tokens.glass;
export const ambient = tokens.ambient;
