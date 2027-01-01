import 'dart:ui';

import 'package:flutter/material.dart';

import '../app/perf.dart';
import 'tokens.dart';

/// Atmospheric Intelligence — glass surface + ambient background layer.
///
/// Every glass surface has a high-contrast solid fallback: when blur is
/// disabled (low-power devices, accessibility) the panel renders the solid
/// elevated color and hierarchy/contrast are preserved.
enum GlassVariant { primary, secondary, floating, ambient }

/// App-level kill switch for backdrop blur (battery / accessibility).
class GlassConfig extends InheritedWidget {
  const GlassConfig({super.key, required this.blurEnabled, required super.child});

  final bool blurEnabled;

  static bool blurAllowed(BuildContext context) {
    final cfg = context.dependOnInheritedWidgetOfExactType<GlassConfig>();
    final disabled = MediaQuery.maybeOf(context)?.disableAnimations ?? false;
    return (cfg?.blurEnabled ?? true) && !disabled && PerfMonitor.instance.blurAllowed;
  }

  @override
  bool updateShouldNotify(GlassConfig old) => blurEnabled != old.blurEnabled;
}

class GlassPanel extends StatelessWidget {
  const GlassPanel({
    super.key,
    required this.child,
    this.variant = GlassVariant.secondary,
    this.padding,
    this.margin,
    this.radius,
    this.onTap,
  });

  final Widget child;
  final GlassVariant variant;
  final EdgeInsetsGeometry? padding;
  final EdgeInsetsGeometry? margin;
  final double? radius;
  final VoidCallback? onTap;

  Color _fill(bool dark) {
    // Translucent tints over the ambient field.
    return switch (variant) {
      GlassVariant.primary =>
        (dark ? AppColorsDark.bgSecondary : AppColorsLight.bgSecondary).withValues(alpha: 0.72),
      GlassVariant.secondary =>
        (dark ? AppColorsDark.bgElevated : AppColorsLight.bgSecondary).withValues(alpha: 0.55),
      GlassVariant.floating =>
        (dark ? AppColorsDark.bgElevated : AppColorsLight.bgSecondary).withValues(alpha: 0.82),
      GlassVariant.ambient =>
        (dark ? AppColorsDark.bgPrimary : AppColorsLight.bgPrimary).withValues(alpha: 0.4),
    };
  }

  Color _solid(bool dark) => switch (variant) {
        GlassVariant.primary =>
          dark ? AppColorsDark.bgSecondary : AppColorsLight.bgSecondary,
        GlassVariant.floating =>
          dark ? AppColorsDark.bgElevated : AppColorsLight.bgSecondary,
        _ => dark ? AppColorsDark.bgElevated : AppColorsLight.bgSecondary,
      };

  double get _blur => switch (variant) {
        GlassVariant.primary => 18,
        GlassVariant.secondary => 10,
        GlassVariant.floating => 24,
        GlassVariant.ambient => 2,
      };

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    final blur = GlassConfig.blurAllowed(context) && variant != GlassVariant.ambient;
    final r = BorderRadius.circular(radius ?? AppRadius.lg.toDouble());
    final borderColor =
        (dark ? const Color(0xFF94BEE9) : const Color(0xFF0B1220)).withValues(alpha: dark ? 0.14 : 0.08);

    final panel = Container(
      padding: padding,
      decoration: BoxDecoration(
        color: blur ? _fill(dark) : _solid(dark),
        borderRadius: r,
        border: Border.all(color: borderColor),
        boxShadow: [
          // Delicate top-edge illumination.
          BoxShadow(
            color: (dark ? Colors.white : Colors.white).withValues(alpha: dark ? 0.06 : 0.5),
            offset: const Offset(0, 1),
            blurRadius: 0,
          ),
          if (variant == GlassVariant.floating)
            BoxShadow(color: Colors.black.withValues(alpha: dark ? 0.45 : 0.16), blurRadius: 32, offset: const Offset(0, 12)),
          if (variant == GlassVariant.secondary || variant == GlassVariant.primary)
            BoxShadow(color: Colors.black.withValues(alpha: dark ? 0.28 : 0.08), blurRadius: 12, offset: const Offset(0, 3)),
        ],
      ),
      child: child,
    );

    final clipped = ClipRRect(
      borderRadius: r,
      child: blur
          ? BackdropFilter(
              filter: ImageFilter.blur(
                sigmaX: _blur * PerfMonitor.instance.blurScale,
                sigmaY: _blur * PerfMonitor.instance.blurScale,
              ),
              child: panel,
            )
          : panel,
    );

    final wrapped = margin != null ? Padding(padding: margin!, child: clipped) : clipped;
    if (onTap == null) return wrapped;
    return Material(
      type: MaterialType.transparency,
      child: InkWell(borderRadius: r, onTap: onTap, child: wrapped),
    );
  }
}

/// Ambient atmosphere — soft drifting light fields behind the app.
/// Static by default on reduced-motion; cheap gradients, no bitmap blur.
class AmbientBackground extends StatefulWidget {
  const AmbientBackground({super.key, this.animate = true});

  final bool animate;

  @override
  State<AmbientBackground> createState() => _AmbientBackgroundState();
}

class _AmbientBackgroundState extends State<AmbientBackground>
    with SingleTickerProviderStateMixin {
  AnimationController? _ctrl;

  @override
  void initState() {
    super.initState();
    final reduce = WidgetsBinding.instance.platformDispatcher.accessibilityFeatures
        .reduceMotion;
    if (widget.animate && !reduce && PerfMonitor.instance.ambientAnimate) {
      _ctrl = AnimationController(vsync: this, duration: const Duration(seconds: 40))
        ..repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _ctrl?.dispose();
    super.dispose();
  }

  Widget _orb(Animation? anim, Alignment begin, Alignment end, Color color, double size) {
    final t = anim ?? const AlwaysStoppedAnimation<double>(0);
    return AnimatedBuilder(
      animation: t,
      builder: (_, __) {
        final a = Alignment.lerp(begin, end, t.value) ?? begin;
        return Align(
          alignment: a,
          child: IgnorePointer(
            child: Container(
              width: size,
              height: size,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                gradient: RadialGradient(colors: [color, color.withValues(alpha: 0)]),
              ),
            ),
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    final a = (dark ? AppColorsDark.accentPrimary : AppColorsLight.accentPrimary)
        .withValues(alpha: dark ? 0.16 : 0.10);
    final v = const Color(0xFF8E7BFF).withValues(alpha: dark ? 0.10 : 0.08);
    final t = const Color(0xFF54D6C8).withValues(alpha: dark ? 0.10 : 0.08);
    return Positioned.fill(
      child: IgnorePointer(
        child: Stack(
          children: [
            _orb(_ctrl, const Alignment(-1.3, -1.2), const Alignment(-0.7, -0.9), a, 520),
            _orb(_ctrl, const Alignment(1.4, 1.2), const Alignment(0.9, 0.8), v, 460),
            _orb(_ctrl, const Alignment(0.8, -0.3), const Alignment(-0.4, 0.4), t, 380),
          ],
        ),
      ),
    );
  }
}
