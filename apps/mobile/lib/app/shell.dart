import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../design_system/glass.dart';
import '../design_system/tokens.dart';
import 'router.dart';

/// Primary mobile navigation — five destinations:
///   Home · Map · [REPORT] · Clips · Profile
/// Report is a raised, accent-colored center action that pushes the composer
/// modally (it is a creation flow, not a browsing destination).
class AppShell extends StatelessWidget {
  const AppShell({super.key, required this.navigationShell});

  final StatefulNavigationShell navigationShell;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final index = navigationShell.currentIndex;
    final blur = GlassConfig.blurAllowed(context);
    return Scaffold(
      extendBody: blur,
      body: navigationShell,
      floatingActionButtonLocation: FloatingActionButtonLocation.centerDocked,
      floatingActionButton: FloatingActionButton(
        heroTag: 'report-fab',
        onPressed: () => context.push(AppRoutes.compose),
        tooltip: 'Report',
        backgroundColor: scheme.primary,
        foregroundColor: scheme.onPrimary,
        shape: const CircleBorder(),
        child: const Icon(Icons.add, size: 30),
      ),
      bottomNavigationBar: ClipRect(
        child: BackdropFilter(
          filter: blur ? ImageFilter.blur(sigmaX: 18, sigmaY: 18) : ImageFilter.blur(),
          child: BottomAppBar(
        color: blur
            ? scheme.surface.withValues(alpha: 0.72)
            : scheme.surface,
        height: 64,
        padding: EdgeInsets.zero,
        child: Row(
          children: [
            _NavItem(icon: Icons.home_outlined, activeIcon: Icons.home, label: 'Home',
                active: index == 0, onTap: () => _go(0)),
            _NavItem(icon: Icons.map_outlined, activeIcon: Icons.map, label: 'Map',
                active: index == 1, onTap: () => _go(1)),
            const Expanded(child: SizedBox()), // FAB dock gap
            _NavItem(icon: Icons.play_circle_outline, activeIcon: Icons.play_circle,
                label: 'Clips', active: index == 2, onTap: () => _go(2)),
            _NavItem(icon: Icons.person_outline, activeIcon: Icons.person, label: 'Profile',
                active: index == 3, onTap: () => _go(3)),
          ],
        ),
      ),
        ),
      ),
    );
  }

  void _go(int i) => navigationShell.goBranch(
        i,
        initialLocation: i == navigationShell.currentIndex,
      );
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
      child: InkWell(
        onTap: onTap,
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(active ? activeIcon : icon, size: 24, color: color),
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
    );
  }
}
