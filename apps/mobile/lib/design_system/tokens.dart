/// GENERATED FILE — do not edit by hand.
/// Source: packages/design-tokens/src/tokens.json
/// Regenerate: npm run generate:dart --workspace @our-intel/design-tokens
library;

import 'package:flutter/material.dart';

abstract final class AppColorsDark {
  // Backgrounds
  static const bgPrimary = Color(0xFF090D14);
  static const bgSecondary = Color(0xFF111824);
  static const bgElevated = Color(0xFF182333);
  static const accentSubtle = Color(0xFF12263C);
  static const successSubtle = Color(0xFF0F2B21);
  static const warningSubtle = Color(0xFF2E2410);
  static const dangerSubtle = Color(0xFF331A1E);
  // Accents
  static const accentPrimary = Color(0xFF39A7FF);
  static const accentPrimaryHover = Color(0xFF5FB7FF);
  static const accentSecondary = Color(0xFF54D6C8);
  // Text
  static const textPrimary = Color(0xFFF4F7FB);
  static const textSecondary = Color(0xFF98A6B8);
  static const textTertiary = Color(0xFF64748C);
  static const textOnAccent = Color(0xFF04121F);
  // Borders
  static const borderDefault = Color(0xFF263447);
  static const borderSubtle = Color(0xFF1B2739);
  static const borderFocus = Color(0xFF39A7FF);
  // Status
  static const success = Color(0xFF36C98F);
  static const warning = Color(0xFFF4B84A);
  static const danger = Color(0xFFF05B68);
  static const info = Color(0xFF39A7FF);
  static const live = Color(0xFFF05B68);
}

abstract final class AppSemanticColorsDark {
  static const verification = <String, Color>{
    'unverified': Color(0xFF98A6B8),
    'corroborated': Color(0xFF54D6C8),
    'verified': Color(0xFF36C98F),
    'disputed': Color(0xFFF4B84A),
    'falseOrRetracted': Color(0xFFF05B68),
  };
  static const incident = <String, Color>{
    'unknown': Color(0xFF98A6B8),
    'developing': Color(0xFFF4B84A),
    'active': Color(0xFFF05B68),
    'resolved': Color(0xFF36C98F),
    'closed': Color(0xFF64748C),
  };
  static const category = <String, Color>{
    'elections': Color(0xFF8E7BFF),
    'security': Color(0xFFF05B68),
    'emergency': Color(0xFFFF7A5C),
    'weather': Color(0xFF39A7FF),
    'infrastructure': Color(0xFF8FA3BC),
    'traffic': Color(0xFFF4B84A),
    'public_activity': Color(0xFF54D6C8),
    'government': Color(0xFF6B93E8),
    'business': Color(0xFFE3B341),
    'community': Color(0xFF36C98F),
    'environment': Color(0xFF4CD080),
    'general': Color(0xFF98A6B8),
  };
}


abstract final class AppColorsLight {
  // Backgrounds
  static const bgPrimary = Color(0xFFF4F7FB);
  static const bgSecondary = Color(0xFFFFFFFF);
  static const bgElevated = Color(0xFFFFFFFF);
  static const accentSubtle = Color(0xFFE3F1FF);
  static const successSubtle = Color(0xFFE2F6EE);
  static const warningSubtle = Color(0xFFFCF1DC);
  static const dangerSubtle = Color(0xFFFBE7E9);
  // Accents
  static const accentPrimary = Color(0xFF0B74D1);
  static const accentPrimaryHover = Color(0xFF0968BD);
  static const accentSecondary = Color(0xFF0E8C7F);
  // Text
  static const textPrimary = Color(0xFF0B1220);
  static const textSecondary = Color(0xFF41506B);
  static const textTertiary = Color(0xFF6B7A94);
  static const textOnAccent = Color(0xFFFFFFFF);
  // Borders
  static const borderDefault = Color(0xFFD6DEE8);
  static const borderSubtle = Color(0xFFE4EAF2);
  static const borderFocus = Color(0xFF0B74D1);
  // Status
  static const success = Color(0xFF1F8F63);
  static const warning = Color(0xFFB47B12);
  static const danger = Color(0xFFC23543);
  static const info = Color(0xFF0B74D1);
  static const live = Color(0xFFC23543);
}

abstract final class AppSemanticColorsLight {
  static const verification = <String, Color>{
    'unverified': Color(0xFF6B7A94),
    'corroborated': Color(0xFF0E8C7F),
    'verified': Color(0xFF1F8F63),
    'disputed': Color(0xFFB47B12),
    'falseOrRetracted': Color(0xFFC23543),
  };
  static const incident = <String, Color>{
    'unknown': Color(0xFF6B7A94),
    'developing': Color(0xFFB47B12),
    'active': Color(0xFFC23543),
    'resolved': Color(0xFF1F8F63),
    'closed': Color(0xFF6B7A94),
  };
  static const category = <String, Color>{
    'elections': Color(0xFF6C5CE7),
    'security': Color(0xFFC23543),
    'emergency': Color(0xFFD45A3C),
    'weather': Color(0xFF0B74D1),
    'infrastructure': Color(0xFF5B6B84),
    'traffic': Color(0xFFB47B12),
    'public_activity': Color(0xFF0E8C7F),
    'government': Color(0xFF3D5FA8),
    'business': Color(0xFF9C7714),
    'community': Color(0xFF1F8F63),
    'environment': Color(0xFF1E8F56),
    'general': Color(0xFF41506B),
  };
}


abstract final class AppSpacing {
  static const s0 = 0.0;
  static const s1 = 2.0;
  static const s2 = 4.0;
  static const s3 = 6.0;
  static const s4 = 8.0;
  static const s5 = 12.0;
  static const s6 = 16.0;
  static const s7 = 20.0;
  static const s8 = 24.0;
  static const s9 = 32.0;
  static const s10 = 40.0;
  static const s11 = 48.0;
  static const s12 = 64.0;
}

abstract final class AppRadius {
  static const sm = 6;
  static const md = 10;
  static const lg = 14;
  static const xl = 20;
  static const pill = 999;
}

abstract final class AppMotion {
  static const instant = Duration(milliseconds: 80);
  static const fast = Duration(milliseconds: 160);
  static const normal = Duration(milliseconds: 240);
  static const slow = Duration(milliseconds: 400);
  static const slower = Duration(milliseconds: 640);
}

abstract final class AppTypography {
  static const fontFamily = 'Inter';
  static const display = TextStyle(
    fontFamily: fontFamily,
    fontSize: 32,
    height: 1.250,
    fontWeight: FontWeight.w600,
  );

  static const titleScreen = TextStyle(
    fontFamily: fontFamily,
    fontSize: 24,
    height: 1.333,
    fontWeight: FontWeight.w600,
  );

  static const titleSection = TextStyle(
    fontFamily: fontFamily,
    fontSize: 18,
    height: 1.444,
    fontWeight: FontWeight.w600,
  );

  static const titleCard = TextStyle(
    fontFamily: fontFamily,
    fontSize: 16,
    height: 1.500,
    fontWeight: FontWeight.w600,
  );

  static const body = TextStyle(
    fontFamily: fontFamily,
    fontSize: 15,
    height: 1.600,
    fontWeight: FontWeight.w400,
  );

  static const bodySmall = TextStyle(
    fontFamily: fontFamily,
    fontSize: 14,
    height: 1.429,
    fontWeight: FontWeight.w400,
  );

  static const meta = TextStyle(
    fontFamily: fontFamily,
    fontSize: 13,
    height: 1.385,
    fontWeight: FontWeight.w500,
  );

  static const caption = TextStyle(
    fontFamily: fontFamily,
    fontSize: 12,
    height: 1.333,
    fontWeight: FontWeight.w500,
  );

  static const overline = TextStyle(
    fontFamily: fontFamily,
    fontSize: 11,
    height: 1.273,
    fontWeight: FontWeight.w600,
  );

  static const stat = TextStyle(
    fontFamily: fontFamily,
    fontSize: 24,
    height: 1.333,
    fontWeight: FontWeight.w600,
  );

  static const statSmall = TextStyle(
    fontFamily: fontFamily,
    fontSize: 16,
    height: 1.375,
    fontWeight: FontWeight.w600,
  );
}
