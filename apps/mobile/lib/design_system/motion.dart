import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'tokens.dart';

/// Motion system — named durations live in [AppMotion] (generated tokens).
/// This file adds the matching curves, a reduced-motion gate, a pressable
/// wrapper, and haptic tiers.
///
/// Semantics:
///  - instant/fast  → interaction feedback (press, hover, toggle)
///  - normal        → standard transitions (nav, cards, fades)
///  - slow/slower   → ambient motion only — never between user + result
abstract final class AppCurves {
  /// Standard: most transitions. easeOutCubic-shaped.
  static const standard = Cubic(0.2, 0, 0, 1);

  /// Decelerate: elements entering the screen.
  static const decelerate = Cubic(0, 0, 0.2, 1);

  /// Accelerate: elements leaving the screen.
  static const accelerate = Cubic(0.4, 0, 1, 1);

  /// Emphasized: slight overshoot — active indicators, success pops.
  static const emphasized = Cubic(0.2, 0, 0, 1.2);
}

abstract final class OiMotion {
  /// True when the OS requests reduced motion. All decorative animation
  /// must degrade to a static state; informational transitions may stay
  /// but should shorten.
  static bool reduce(BuildContext context) =>
      MediaQuery.maybeOf(context)?.disableAnimations ?? false;

  /// Returns [duration] normally, or ~instant when reduced motion is on.
  static Duration of(BuildContext context, Duration duration) =>
      reduce(context) ? const Duration(milliseconds: 1) : duration;
}

/// Semantic haptic tiers — one call site per action class keeps usage
/// consistent. Flutter routes these through the platform's own "touch
/// feedback" setting, so device settings are respected automatically.
abstract final class OiHaptics {
  /// Navigation taps, tab switches.
  static void nav() => HapticFeedback.lightImpact();

  /// Filter chips, pickers, segmented controls.
  static void select() => HapticFeedback.selectionClick();

  /// Completed action: publish, save, confirm.
  static void success() => HapticFeedback.mediumImpact();

  /// Important confirmation or destructive step.
  static void warning() => HapticFeedback.heavyImpact();
}

/// Pressable wrapper — soft scale-down while pressed (0.97), releases with
/// a standard curve. Compositor-cheap: a single `Transform.scale`, no
/// opacity or blur involvement.
class OiPressable extends StatefulWidget {
  const OiPressable({
    super.key,
    required this.child,
    this.onTap,
    this.onLongPress,
    this.scale = 0.97,
    this.haptic = false,
  });

  final Widget child;
  final VoidCallback? onTap;
  final VoidCallback? onLongPress;
  final double scale;

  /// Fires [OiHaptics.nav] on tap-down when true.
  final bool haptic;

  @override
  State<OiPressable> createState() => _OiPressableState();
}

class _OiPressableState extends State<OiPressable> {
  bool _down = false;

  void _set(bool v) {
    if (_down != v) setState(() => _down = v);
  }

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTapDown: (_) {
        _set(true);
        if (widget.haptic) OiHaptics.nav();
      },
      onTapUp: (_) => _set(false),
      onTapCancel: () => _set(false),
      onTap: widget.onTap,
      onLongPress: widget.onLongPress,
      child: AnimatedScale(
        scale: _down ? widget.scale : 1,
        duration: OiMotion.of(context, AppMotion.fast),
        curve: AppCurves.standard,
        child: widget.child,
      ),
    );
  }
}

/// One-shot success pop — wraps [child] and pops it once when [trigger]
/// flips true (e.g. after an async action resolves).
class OiSuccessPop extends StatelessWidget {
  const OiSuccessPop({super.key, required this.child, required this.trigger});

  final Widget child;
  final bool trigger;

  @override
  Widget build(BuildContext context) {
    return TweenAnimationBuilder<double>(
      key: ValueKey(trigger),
      tween: Tween(begin: trigger ? 1.14 : 1.0, end: 1.0),
      duration: OiMotion.of(context, AppMotion.normal),
      curve: AppCurves.emphasized,
      builder: (context, v, _) => Transform.scale(scale: v, child: child),
    );
  }
}

/// Standard page transition for pushed routes — fade + 24px rise,
/// spatially continuous (content arrives from below, not sideways).
class OiPageTransition extends StatelessWidget {
  const OiPageTransition({super.key, required this.animation, required this.child});

  final Animation<double> animation;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final curved = CurvedAnimation(parent: animation, curve: AppCurves.decelerate);
    return FadeTransition(
      opacity: curved,
      child: SlideTransition(
        position: Tween<Offset>(
          begin: const Offset(0, 0.045),
          end: Offset.zero,
        ).animate(curved),
        child: child,
      ),
    );
  }
}
