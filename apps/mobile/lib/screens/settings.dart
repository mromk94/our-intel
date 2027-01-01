import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/net.dart';
import '../app/perf.dart';
import '../app/prefs.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/tokens.dart';
import '../main.dart' show FoundationStatusScreen;

/// Settings hub — account, privacy, notifications, blocked, backend status.
class SettingsScreen extends StatelessWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Settings',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          _tile(context, Icons.person_outline, 'Account', AppRoutes.settingsAccount),
          _tile(context, Icons.lock_outline, 'Privacy', AppRoutes.settingsPrivacy),
          _tile(context, Icons.notifications_outlined, 'Notifications',
              AppRoutes.settingsNotifications),
          _tile(context, Icons.block, 'Blocked accounts', AppRoutes.settingsBlocked),
          const Divider(height: AppSpacing.s8),
          // Data Saver (Prompt 09) — manual low-data mode.
          ListenableBuilder(
            listenable: NetMonitor.instance,
            builder: (context, _) {
              final net = NetMonitor.instance;
              return SwitchListTile(
                contentPadding: EdgeInsets.zero,
                secondary: Icon(Icons.data_saver_on,
                    color: Theme.of(context).colorScheme.primary),
                title: const Text('Data Saver'),
                subtitle: Text(
                  net.constrained && !net.dataSaver
                      ? 'On automatically — connection is weak'
                      : 'Smaller images, less background loading',
                ),
                value: net.dataSaver,
                onChanged: (v) => net.setDataSaver(v),
              );
            },
          ),
          // Performance mode (Prompt 10) — Auto / High / Balanced / Lite.
          ListenableBuilder(
            listenable: PerfMonitor.instance,
            builder: (context, _) {
              final p = PerfMonitor.instance;
              return Padding(
                padding: const EdgeInsets.symmetric(vertical: AppSpacing.s3),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(Icons.speed, color: Theme.of(context).colorScheme.primary),
                        const SizedBox(width: AppSpacing.s4),
                        const Text('Performance', style: AppTypography.titleCard),
                      ],
                    ),
                    Padding(
                      padding: const EdgeInsets.only(left: 40, top: 4),
                      child: Text(
                        'Using ${p.profile.name}${p.mode == PerfMode.auto ? ' (auto)' : ''} · detected: ${p.caps.describe()}',
                        style: AppTypography.caption.copyWith(
                            color: Theme.of(context).colorScheme.onSurfaceVariant),
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.only(left: 40, top: AppSpacing.s3),
                      child: SegmentedButton<PerfMode>(
                        segments: const [
                          ButtonSegment(value: PerfMode.auto, label: Text('Auto')),
                          ButtonSegment(value: PerfMode.full, label: Text('High')),
                          ButtonSegment(value: PerfMode.balanced, label: Text('Balanced')),
                          ButtonSegment(value: PerfMode.lite, label: Text('Lite')),
                        ],
                        selected: {p.mode},
                        onSelectionChanged: (s) => p.setMode(s.first),
                        style: const ButtonStyle(
                          visualDensity: VisualDensity.compact,
                        ),
                      ),
                    ),
                    if (p.profile == PerfProfile.lite)
                      Padding(
                        padding: const EdgeInsets.only(left: 40, top: 4),
                        child: Text(
                          'Some effects are off — maps still work, just simpler. Switch back any time.',
                          style: AppTypography.caption.copyWith(
                              color: Theme.of(context).colorScheme.onSurfaceVariant),
                        ),
                      ),
                  ],
                ),
              );
            },
          ),
          const Divider(height: AppSpacing.s8),
          // Personalization (Prompt 13) — feed defaults, density, autoplay,
          // guidance. Followed places/topics live under their own screens.
          ListenableBuilder(
            listenable: UserPrefs.instance,
            builder: (context, _) {
              final p = UserPrefs.instance;
              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(children: [
                    Icon(Icons.tune, color: Theme.of(context).colorScheme.primary),
                    const SizedBox(width: AppSpacing.s4),
                    const Text('Preferences', style: AppTypography.titleCard),
                  ]),
                  Padding(
                    padding: const EdgeInsets.only(left: 40, top: AppSpacing.s3),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Default feed', style: AppTypography.caption),
                        const SizedBox(height: 4),
                        SegmentedButton<String>(
                          segments: const [
                            ButtonSegment(value: 'for-you', label: Text('For You')),
                            ButtonSegment(value: 'following', label: Text('Following')),
                            ButtonSegment(value: 'global', label: Text('Global')),
                          ],
                          selected: {p.defaultSegment},
                          onSelectionChanged: (s) =>
                              p.update(() => p.defaultSegment = s.first),
                          style: const ButtonStyle(visualDensity: VisualDensity.compact),
                        ),
                        const SizedBox(height: AppSpacing.s4),
                        Text('Card density', style: AppTypography.caption),
                        const SizedBox(height: 4),
                        SegmentedButton<String>(
                          segments: const [
                            ButtonSegment(value: 'comfortable', label: Text('Comfortable')),
                            ButtonSegment(value: 'compact', label: Text('Compact')),
                          ],
                          selected: {p.density},
                          onSelectionChanged: (s) =>
                              p.update(() => p.density = s.first),
                          style: const ButtonStyle(visualDensity: VisualDensity.compact),
                        ),
                        const SizedBox(height: AppSpacing.s4),
                        Text('Video autoplay', style: AppTypography.caption),
                        const SizedBox(height: 4),
                        SegmentedButton<String>(
                          segments: const [
                            ButtonSegment(value: 'wifi', label: Text('On Wi-Fi')),
                            ButtonSegment(value: 'always', label: Text('Always')),
                            ButtonSegment(value: 'never', label: Text('Never')),
                          ],
                          selected: {p.autoplay},
                          onSelectionChanged: (s) =>
                              p.update(() => p.autoplay = s.first),
                          style: const ButtonStyle(visualDensity: VisualDensity.compact),
                        ),
                        SwitchListTile(
                          contentPadding: EdgeInsets.zero,
                          title: const Text('Tips & guidance'),
                          subtitle: const Text('Off when you know your way around'),
                          value: p.guidance,
                          onChanged: (v) => p.update(() => p.guidance = v),
                        ),
                      ],
                    ),
                  ),
                ],
              );
            },
          ),
          const Divider(height: AppSpacing.s8),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: Icon(Icons.help_outline, color: Theme.of(context).colorScheme.primary),
            title: const Text('Help'),
            subtitle: const Text('Replay the quick tour of the app'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.push('/onboarding'),
          ),
          _tile(context, Icons.dns_outlined, 'Backend status', AppRoutes.settingsStatus),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: Icon(Icons.palette_outlined, color: Theme.of(context).colorScheme.primary),
            title: const Text('Design system'),
            subtitle: const Text('Component showcase'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.push(AppRoutes.designSystem),
          ),
          const Divider(height: AppSpacing.s8),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: Icon(Icons.logout, color: Theme.of(context).colorScheme.error),
            title: Text('Sign out',
                style: TextStyle(color: Theme.of(context).colorScheme.error)),
            onTap: () => context.go(AppRoutes.authWelcome),
          ),
        ],
      ),
    );
  }

  Widget _tile(BuildContext context, IconData icon, String label, String route) {
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: Icon(icon, color: Theme.of(context).colorScheme.primary),
      title: Text(label, style: AppTypography.titleCard),
      trailing: const Icon(Icons.chevron_right),
      onTap: () => context.push(route),
    );
  }
}

/// Account settings — identity, security, data.
class AccountSettingsScreen extends StatelessWidget {
  const AccountSettingsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Account',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: const [
          ListTile(title: Text('Email'), subtitle: Text('you@example.com')),
          ListTile(title: Text('Phone'), subtitle: Text('Not set')),
          ListTile(title: Text('Password'), subtitle: Text('Last changed recently')),
          ListTile(title: Text('Download my data'), subtitle: Text('Export archive')),
        ],
      ),
    );
  }
}

/// Privacy settings — anonymity defaults, location precision, visibility.
class PrivacySettingsScreen extends StatelessWidget {
  const PrivacySettingsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Privacy',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Anonymous by default'),
            subtitle: const Text('Hide your identity on new reports'),
            value: false,
            onChanged: (_) {},
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Precise location'),
            subtitle: const Text('Share exact coordinates on reports'),
            value: true,
            onChanged: (_) {},
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Public profile'),
            subtitle: const Text('Anyone can view your reports'),
            value: true,
            onChanged: (_) {},
          ),
        ],
      ),
    );
  }
}

/// Notification settings — channels and per-area subscriptions.
class NotificationSettingsScreen extends StatelessWidget {
  const NotificationSettingsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Notification settings',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Report updates'),
            subtitle: const Text('Verification changes on reports you watch'),
            value: true,
            onChanged: (_) {},
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Followed areas'),
            subtitle: const Text('New reports in Lagos, Nigeria'),
            value: true,
            onChanged: (_) {},
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Direct messages'),
            value: true,
            onChanged: (_) {},
          ),
        ],
      ),
    );
  }
}

/// Blocked accounts — list + unblock.
class BlockedAccountsScreen extends StatelessWidget {
  const BlockedAccountsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const ScreenScaffold(
      title: 'Blocked accounts',
      child: EmptyView(
        icon: Icons.block,
        title: 'No blocked accounts',
        body: 'People you block cannot see your reports or message you.',
      ),
    );
  }
}

/// Backend status — keeps the Prompt 01 connectivity proof reachable
/// (developer/diagnostic surface).
class BackendStatusScreen extends StatelessWidget {
  const BackendStatusScreen({super.key});

  @override
  Widget build(BuildContext context) => const FoundationStatusScreen();
}
