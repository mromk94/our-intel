import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../design_system/glass.dart';
import '../design_system/motion.dart';
import '../design_system/tokens.dart';

/// First-run guided onboarding — four short slides covering what Our
/// Intel does, discovery, publishing + why location matters, and how
/// verification/notifications work. Skippable; shown once
/// (`oi_onboarded` in SharedPreferences); restartable from Settings.
class OnboardingScreen extends StatefulWidget {
  const OnboardingScreen({super.key});

  /// Push the onboarding flow once, unless the user already finished it.
  static Future<void> showIfNeeded(BuildContext context) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getBool('oi_onboarded') == true) return;
    } catch (_) {/* show anyway */}
    if (context.mounted) context.push('/onboarding');
  }

  static const _slides = [
    (
      icon: Icons.public,
      title: 'Discover what\'s happening',
      body: 'Reports from real people — feed, map and Around You surface '
          'what\'s going on in the places you care about.',
    ),
    (
      icon: Icons.edit_note,
      title: 'Report what you see',
      body: 'Tap Report and describe it in plain words. A broad area is '
          'enough — your exact position is never required.',
    ),
    (
      icon: Icons.place_outlined,
      title: 'Follow places that matter',
      body: 'Follow countries, cities or neighbourhoods — and topics. '
          'Choose instant alerts or a digest for each one.',
    ),
    (
      icon: Icons.groups_outlined,
      title: 'Help the community understand',
      body: 'Confirm what you witnessed, add evidence, discuss — that\'s '
          'how developing situations become clear.',
    ),
    (
      icon: Icons.verified_outlined,
      title: 'Check before you share',
      body: 'Reports start unverified and earn their label openly. Look '
          'at the badge before passing anything on as fact.',
    ),
  ];

  @override
  State<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends State<OnboardingScreen> {
  final _page = PageController();
  int _idx = 0;

  Future<void> _markDone() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool('oi_onboarded', true);
    } catch (_) {/* noop */}
  }

  Future<void> _finish() async {
    await _markDone();
    if (mounted) context.pop();
  }

  @override
  void dispose() {
    _page.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final last = _idx == OnboardingScreen._slides.length - 1;
    return Scaffold(
      body: Stack(
        children: [
          const AmbientBackground(),
          SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(AppSpacing.s6),
            child: Column(
              children: [
                Align(
                  alignment: Alignment.topRight,
                  child: TextButton(onPressed: _finish, child: const Text('Skip')),
                ),
                Expanded(
                  child: PageView.builder(
                    controller: _page,
                    itemCount: OnboardingScreen._slides.length,
                    onPageChanged: (i) => setState(() => _idx = i),
                    itemBuilder: (_, i) {
                      final s = OnboardingScreen._slides[i];
                      return GlassPanel(
                        margin: const EdgeInsets.symmetric(vertical: AppSpacing.s8),
                        padding: const EdgeInsets.all(AppSpacing.s7),
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Icon(s.icon, size: 56, color: scheme.primary),
                            const SizedBox(height: AppSpacing.s5),
                            Text(s.title, style: AppTypography.titleScreen, textAlign: TextAlign.center),
                            const SizedBox(height: AppSpacing.s4),
                            Text(
                              s.body,
                              textAlign: TextAlign.center,
                              style: AppTypography.body.copyWith(color: scheme.onSurfaceVariant, height: 1.55),
                            ),
                          ],
                        ),
                      );
                    },
                  ),
                ),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    for (var i = 0; i < OnboardingScreen._slides.length; i++)
                      AnimatedContainer(
                        duration: OiMotion.of(context, AppMotion.fast),
                        width: i == _idx ? 20 : 6,
                        height: 6,
                        margin: const EdgeInsets.symmetric(horizontal: 3),
                        decoration: BoxDecoration(
                          color: i == _idx ? scheme.primary : scheme.outline.withValues(alpha: 0.5),
                          borderRadius: BorderRadius.circular(3),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: AppSpacing.s5),
                if (last)
                  TextButton(
                    onPressed: () async {
                      await _markDone();
                      if (context.mounted) context.go('/learn');
                    },
                    child: const Text('See a guided example →'),
                  ),
                const SizedBox(height: AppSpacing.s2),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: () {
                      OiHaptics.select();
                      if (last) {
                        _finish();
                      } else {
                        _page.nextPage(
                          duration: OiMotion.of(context, AppMotion.normal),
                          curve: AppCurves.standard,
                        );
                      }
                    },
                    child: Text(last ? 'Get started' : 'Next'),
                  ),
                ),
              ],
            ),
          ),
          ),
        ],
      ),
    );
  }
}
