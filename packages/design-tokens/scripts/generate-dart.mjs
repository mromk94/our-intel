#!/usr/bin/env node
/**
 * Generates `apps/mobile/lib/design_system/tokens.dart` from tokens.json so
 * Flutter consumes the same semantic values as web/admin — no drift.
 *
 *   npm run generate:dart --workspace @our-intel/design-tokens
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const tokens = JSON.parse(readFileSync(join(here, '../src/tokens.json'), 'utf8'));
const out = join(here, '../../../apps/mobile/lib/design_system/tokens.dart');

const hex = (value) => {
  const h = value.replace('#', '');
  return h.length === 6 ? `0xFF${h.toUpperCase()}` : `0x${h.toUpperCase()}`;
};

const colorClass = (name, obj) => {
  const fields = (o, prefix = '') =>
    Object.entries(o)
      .map(([k, v]) => {
        const field = prefix + k;
        return typeof v === 'string' && v.startsWith('#')
          ? `  static const ${field} = Color(${hex(v)});`
          : null;
      })
      .filter(Boolean)
      .join('\n');
  return `abstract final class ${name} {\n${fields(obj)}\n}`;
};

const themeBlock = (themeName, theme) => `
abstract final class AppColors${themeName === 'dark' ? 'Dark' : 'Light'} {
  // Backgrounds
  static const bgPrimary = Color(${hex(theme.bg.primary)});
  static const bgSecondary = Color(${hex(theme.bg.secondary)});
  static const bgElevated = Color(${hex(theme.bg.elevated)});
  static const accentSubtle = Color(${hex(theme.bg.accentSubtle)});
  static const successSubtle = Color(${hex(theme.bg.successSubtle)});
  static const warningSubtle = Color(${hex(theme.bg.warningSubtle)});
  static const dangerSubtle = Color(${hex(theme.bg.dangerSubtle)});
  // Accents
  static const accentPrimary = Color(${hex(theme.accent.primary)});
  static const accentPrimaryHover = Color(${hex(theme.accent.primaryHover)});
  static const accentSecondary = Color(${hex(theme.accent.secondary)});
  // Text
  static const textPrimary = Color(${hex(theme.text.primary)});
  static const textSecondary = Color(${hex(theme.text.secondary)});
  static const textTertiary = Color(${hex(theme.text.tertiary)});
  static const textOnAccent = Color(${hex(theme.text.onAccent)});
  // Borders
  static const borderDefault = Color(${hex(theme.border.default)});
  static const borderSubtle = Color(${hex(theme.border.subtle)});
  static const borderFocus = Color(${hex(theme.border.focus)});
  // Status
  static const success = Color(${hex(theme.status.success)});
  static const warning = Color(${hex(theme.status.warning)});
  static const danger = Color(${hex(theme.status.danger)});
  static const info = Color(${hex(theme.status.info)});
  static const live = Color(${hex(theme.status.live)});
}

abstract final class AppSemanticColors${themeName === 'dark' ? 'Dark' : 'Light'} {
  static const verification = <String, Color>{
${Object.entries(theme.verification)
  .map(([k, v]) => `    '${k}': Color(${hex(v)}),`)
  .join('\n')}
  };
  static const incident = <String, Color>{
${Object.entries(theme.incident)
  .map(([k, v]) => `    '${k}': Color(${hex(v)}),`)
  .join('\n')}
  };
  static const category = <String, Color>{
${Object.entries(theme.category)
  .map(([k, v]) => `    '${k}': Color(${hex(v)}),`)
  .join('\n')}
  };
}
`;

const dart = `/// GENERATED FILE — do not edit by hand.
/// Source: packages/design-tokens/src/tokens.json
/// Regenerate: npm run generate:dart --workspace @our-intel/design-tokens
library;

import 'package:flutter/material.dart';
${themeBlock('dark', tokens.color.dark)}
${themeBlock('light', tokens.color.light)}

abstract final class AppSpacing {
${Object.entries(tokens.spacing)
  .map(([k, v]) => `  static const s${k} = ${v}.0;`)
  .join('\n')}
}

abstract final class AppRadius {
${Object.entries(tokens.radius)
  .map(([k, v]) => `  static const ${k} = ${parseFloat(v)};`)
  .join('\n')}
}

abstract final class AppMotion {
${Object.entries(tokens.motion.duration)
  .map(([k, v]) => `  static const ${k} = Duration(milliseconds: ${v});`)
  .join('\n')}
}

abstract final class AppTypography {
  static const fontFamily = 'Inter';
${Object.entries(tokens.typography.scale)
  .map(([name, s]) => {
    const size = parseFloat(s.fontSize);
    const height = parseFloat(s.lineHeight) / size;
    return `  static const ${name} = TextStyle(
    fontFamily: fontFamily,
    fontSize: ${size},
    height: ${height.toFixed(3)},
    fontWeight: FontWeight.w${s.fontWeight},
  );`;
  })
  .join('\n\n')}
}
`;

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, dart);
console.log(`[design-tokens] generated ${out}`);
