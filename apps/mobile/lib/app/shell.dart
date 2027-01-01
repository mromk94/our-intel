import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../design_system/glass.dart';
import '../design_system/motion.dart';
import '../design_system/tokens.dart';
import 'net_banner.dart';
import 'router.dart';

/// Primary mobile navigation — a floating glass pill carrying all five
/// destinations:  Home · Map · [REPORT] · Clips · Profile
///
/// Report is a raised accent circle centered inside the pill — visually
/// prominent without stealing a tap target. The pill is safe-area aware,
/// translucent (backdrop blur when the device supports it), and items
/// animate their active state (icon cross-fade + accent indicator).
class AppShell extends StatelessWidget {
  const AppShell({super.key, required this.navigationShell});

  final StatefulNavigationShell navigationShell;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final index = navigationShell.currentIndex;
    final blur = GlassConfig.blurAllowed(context);
    return Scaffold(
      extendBody: true,
      body: Column(
        children: [
          const SafeArea(bottom: false, child: OiNetBar()),
          Expanded(child: navigationShell),
        ],
      ),
      bottomNavigationBar: SafeArea(
        minimum: const EdgeInsets.fromLTRB(16, 0, 16, 14),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(AppRadius.pill.toDouble()),
          child: BackdropFilter(
            filter:
                blur ? ImageFilter.blur(sigmaX: 20, sigmaY: 20) : ImageFilter.blur(),
            child: Container(
              height: 66,
              decoration: BoxDecoration(
                color: blur
                    ? scheme.surface.withValues(alpha: 0.72)
                    : scheme.surface,
                borderRadius: BorderRadius.circular(AppRadius.pill.toDouble()),
                border: Border.all(
                  color: const Color(0xFF94BEE9).withValues(alpha: 0.14),
                  width: 1,
                ),
                boxShadow: const [
                  BoxShadow(
                    color: Color(0x55000000),
                    blurRadius: 24,
                    offset: Offset(0, 10),
                  ),
                ],
              ),
              child: Row(
                children: [
                  _NavItem(icon: Icons.home_outlined, activeIcon: Icons.home, label: 'Home',
                      active: index == 0, onTap: () => _go(0)),
                  _NavItem(icon: Icons.map_outlined, activeIcon: Icons.map, label: 'Map',
                      active: index == 1, onTap: () => _go(1)),
                  _ReportButton(
                    onTap: () {
                      OiHaptics.success();
                      context.push(AppRoutes.compose);
                    },
                    onLongPress: () => _showQuickActions(context),
                  ),
                  _NavItem(icon: Icons.play_circle_outline, activeIcon: Icons.play_circle,
                      label: 'Clips', active: index == 2, onTap: () => _go(2)),
                  _NavItem(icon: Icons.person_outline, activeIcon: Icons.person, label: 'Profile',
                      active: index == 3, onTap: () => _go(3)),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _go(int i) {
    OiHaptics.nav();
    navigationShell.goBranch(
      i,
      initialLocation: i == navigationShell.currentIndex,
    );
  }

  /// Quick-action surface (Prompt 07) — long-press the Report button for
  /// the handful of things people most often want next.
  static void _showQuickActions(BuildContext context) {
    OiHaptics.select();
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (ctx) {
        void go(String route) {
          Navigator.of(ctx).pop();
          context.push(route);
        }
        return SafeArea(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: Text('Quick actions', style: AppTypography.overline),
                ),
              ),
              ListTile(
                leading: const Icon(Icons.edit_note),
                title: const Text('Report something'),
                onTap: () => go(AppRoutes.compose),
              ),
              ListTile(
                leading: const Icon(Icons.search),
                title: const Text('Search an area or topic'),
                onTap: () => go(AppRoutes.search),
              ),
              ListTile(
                leading: const Icon(Icons.near_me_outlined),
                title: const Text('View nearby Intel'),
                onTap: () => go(AppRoutes.map),
              ),
              ListTile(
                leading: const Icon(Icons.bookmark_outline),
                title: const Text('Open saved reports'),
                onTap: () => go(AppRoutes.collections),
              ),
              ListTile(
                leading: const Icon(Icons.add_location_alt_outlined),
                title: const Text('Follow a location'),
                onTap: () => go(AppRoutes.trends),
              ),
              const SizedBox(height: 8),
            ],
          ),
        );
      },
    );
  }
}

class _NavItem extends StatelessWidget {
  const _NavItem({
    required this.icon,
    required this.activeIcon,
    required this.label,
    required this.active,
    required this.onTap,
  });

  final IconData icon;
  final IconData activeIcon;
  final String label;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final color = active ? scheme.primary : scheme.onSurfaceVariant;
    return Expanded(
      child: Semantics(
        button: true,
        selected: active,
        label: '$label tab',
        child: InkWell(
          onTap: onTap,
          child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            // Active indicator — a small accent pill that springs in.
            AnimatedContainer(
              duration: OiMotion.of(context, AppMotion.fast),
              curve: AppCurves.emphasized,
              width: active ? 14 : 0,
              height: 3,
              decoration: BoxDecoration(
                color: scheme.primary,
                borderRadius: BorderRadius.circular(AppRadius.pill.toDouble()),
              ),
            ),
            const SizedBox(height: 3),
            // Icon cross-fade between outlined/filled variants.
            AnimatedSwitcher(
              duration: OiMotion.of(context, AppMotion.fast),
              transitionBuilder: (child, anim) => ScaleTransition(
                scale: CurvedAnimation(parent: anim, curve: AppCurves.emphasized),
                child: FadeTransition(opacity: anim, child: child),
              ),
              child: Icon(
                active ? activeIcon : icon,
                key: ValueKey(active),
                size: 24,
                color: color,
              ),
            ),
            const SizedBox(height: 2),
            Text(
              label,
              style: AppTypography.caption.copyWith(
                color: color,
                fontWeight: active ? FontWeight.w600 : FontWeight.w500,
              ),
            ),
          ],
          ),
        ),
      ),
    );
  }
}

class _ReportButton extends StatelessWidget {
  const _ReportButton({required this.onTap, this.onLongPress});

  final VoidCallback onTap;
  final VoidCallback? onLongPress;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return OiPressable(
      scale: 0.92,
      onTap: onTap,
      onLongPress: onLongPress,
      child: Tooltip(
        message: 'Report — long-press for quick actions',
        child: Container(
          width: 52,
          height: 52,
          margin: const EdgeInsets.symmetric(horizontal: 4),
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            gradient: const LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [Color(0xFF39A7FF), Color(0xFF1F8FE8)],
            ),
            boxShadow: [
              BoxShadow(
                color: scheme.primary.withValues(alpha: 0.4),
                blurRadius: 16,
                offset: const Offset(0, 6),
              ),
            ],
          ),
          child: Icon(Icons.add_rounded, color: scheme.onPrimary, size: 30),
        ),
      ),
    );
  }
}
