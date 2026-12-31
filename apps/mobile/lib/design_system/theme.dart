import 'package:flutter/material.dart';

import 'tokens.dart';

/// OUR INTEL theme — dark-first, assembled entirely from generated tokens.
/// Never hardcode colors in screens; consume [OiColors] / ThemeData.
abstract final class AppTheme {
  static ThemeData dark() => _build(
        brightness: Brightness.dark,
        bgPrimary: AppColorsDark.bgPrimary,
        bgSecondary: AppColorsDark.bgSecondary,
        bgElevated: AppColorsDark.bgElevated,
        accent: AppColorsDark.accentPrimary,
        accentSecondary: AppColorsDark.accentSecondary,
        textPrimary: AppColorsDark.textPrimary,
        textSecondary: AppColorsDark.textSecondary,
        border: AppColorsDark.borderDefault,
      );

  static ThemeData light() => _build(
        brightness: Brightness.light,
        bgPrimary: AppColorsLight.bgPrimary,
        bgSecondary: AppColorsLight.bgSecondary,
        bgElevated: AppColorsLight.bgElevated,
        accent: AppColorsLight.accentPrimary,
        accentSecondary: AppColorsLight.accentSecondary,
        textPrimary: AppColorsLight.textPrimary,
        textSecondary: AppColorsLight.textSecondary,
        border: AppColorsLight.borderDefault,
      );

  static ThemeData _build({
    required Brightness brightness,
    required Color bgPrimary,
    required Color bgSecondary,
    required Color bgElevated,
    required Color accent,
    required Color accentSecondary,
    required Color textPrimary,
    required Color textSecondary,
    required Color border,
  }) {
    final scheme = ColorScheme(
      brightness: brightness,
      primary: accent,
      onPrimary: brightness == Brightness.dark
          ? AppColorsDark.textOnAccent
          : AppColorsLight.textOnAccent,
      secondary: accentSecondary,
      onSecondary: textPrimary,
      error: brightness == Brightness.dark ? AppColorsDark.danger : AppColorsLight.danger,
      onError: textPrimary,
      surface: bgSecondary,
      onSurface: textPrimary,
      surfaceContainerHighest: bgElevated,
      outline: border,
    );

    return ThemeData(
      useMaterial3: true,
      brightness: brightness,
      colorScheme: scheme,
      scaffoldBackgroundColor: bgPrimary,
      fontFamily: AppTypography.fontFamily,
      dividerColor: border,
      textTheme: const TextTheme(
        displayMedium: AppTypography.display,
        headlineMedium: AppTypography.titleScreen,
        titleLarge: AppTypography.titleSection,
        titleMedium: AppTypography.titleCard,
        bodyLarge: AppTypography.body,
        bodyMedium: AppTypography.bodySmall,
        labelLarge: AppTypography.meta,
        labelSmall: AppTypography.caption,
      ).apply(bodyColor: textPrimary, displayColor: textPrimary),
      appBarTheme: AppBarTheme(
        backgroundColor: bgPrimary,
        foregroundColor: textPrimary,
        elevation: 0,
        centerTitle: false,
      ),
      bottomNavigationBarTheme: BottomNavigationBarThemeData(
        backgroundColor: bgSecondary,
        selectedItemColor: accent,
        unselectedItemColor: textSecondary,
        type: BottomNavigationBarType.fixed,
        elevation: 0,
      ),
      cardTheme: CardThemeData(
        color: bgSecondary,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
          side: BorderSide(color: border.withValues(alpha: 0.6)),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: bgSecondary,
        hintStyle: AppTypography.body.copyWith(color: textSecondary),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
          borderSide: BorderSide(color: border),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
          borderSide: BorderSide(color: border),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
          borderSide: const BorderSide(color: AppColorsDark.accentPrimary, width: 2),
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: accent,
          foregroundColor: scheme.onPrimary,
          minimumSize: const Size(0, 48),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
          ),
          textStyle: AppTypography.meta.copyWith(fontWeight: FontWeight.w600),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: textPrimary,
          minimumSize: const Size(0, 48),
          side: BorderSide(color: border),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
          ),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(foregroundColor: accent),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: bgElevated,
        contentTextStyle: AppTypography.bodySmall.copyWith(color: textPrimary),
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
        ),
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: bgSecondary,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(
            top: Radius.circular(AppRadius.xl.toDouble()),
          ),
        ),
      ),
    );
  }
}

/// Semantic color accessors — resolves the right palette from context so
/// components stay theme-agnostic.
extension OiColors on BuildContext {
  Map<String, Color> get verificationColors => Theme.of(this).brightness == Brightness.dark
      ? AppSemanticColorsDark.verification
      : AppSemanticColorsLight.verification;

  Map<String, Color> get incidentColors => Theme.of(this).brightness == Brightness.dark
      ? AppSemanticColorsDark.incident
      : AppSemanticColorsLight.incident;

  Map<String, Color> get categoryColors => Theme.of(this).brightness == Brightness.dark
      ? AppSemanticColorsDark.category
      : AppSemanticColorsLight.category;
}
