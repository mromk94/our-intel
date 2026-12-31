import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/tokens.dart';

/// Own profile — identity, stats grid, tabs (Reports / Media / Collections),
/// entry points to edit profile, followers/following, settings, sign out.
class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ScreenScaffold(
      title: 'Profile',
      actions: [
        IconButton(
          icon: const Icon(Icons.settings_outlined),
          tooltip: 'Settings',
          onPressed: () => context.push(AppRoutes.settings),
        ),
      ],
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          Row(
            children: [
              CircleAvatar(
                radius: 34,
                backgroundColor: scheme.primary.withValues(alpha: 0.15),
                child: Text('YO', style: AppTypography.titleScreen.copyWith(color: scheme.primary)),
              ),
              const SizedBox(width: AppSpacing.s5),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Your Name', style: AppTypography.titleSection),
                    Text('@you', style: AppTypography.meta.copyWith(color: scheme.onSurfaceVariant)),
                    const SizedBox(height: AppSpacing.s2),
                    const LocationPill(countryCode: 'NG', label: 'Lagos, Nigeria'),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.s5),
          Row(
            children: [
              _stat('128', 'Reports'),
              _stat('4.2k', 'Followers', onTap: () => context.push(AppRoutes.followers)),
              _stat('312', 'Following', onTap: () => context.push(AppRoutes.following)),
              _stat('89%', 'Verified'),
            ],
          ),
          const SizedBox(height: AppSpacing.s5),
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: () => context.push(AppRoutes.editProfile),
                  child: const Text('Edit profile'),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.s6),
          const EmptyView(
            icon: Icons.article_outlined,
            title: 'No reports yet',
            body: 'Your published reports will appear here.',
          ),
        ],
      ),
    );
  }

  Widget _stat(String value, String label, {VoidCallback? onTap}) {
    return Expanded(
      child: InkWell(
        onTap: onTap,
        child: Column(
          children: [
            Text(value, style: AppTypography.statSmall),
            Text(label, style: AppTypography.caption),
          ],
        ),
      ),
    );
  }
}

/// Public profile — same surface, other user's identity + Follow action.
class PublicProfileScreen extends StatelessWidget {
  const PublicProfileScreen({super.key, required this.userId});

  final String userId;

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: '@$userId',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          ProfileCard(
            name: 'Adaeze Okonkwo',
            handle: userId,
            meta: 'Lagos, Nigeria · 342 reports',
            verified: true,
            trailing: ElevatedButton(
              onPressed: () => ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(content: Text('Following @adaeze_field')),
              ),
              child: const Text('Follow'),
            ),
          ),
          const SizedBox(height: AppSpacing.s6),
          const EmptyView(
            icon: Icons.article_outlined,
            title: 'Reports',
            body: 'Public reports by this correspondent appear here.',
          ),
        ],
      ),
    );
  }
}

/// Followers / Following lists — shared list surface.
class FollowListScreen extends StatelessWidget {
  const FollowListScreen({super.key, required this.kind});

  final String kind; // 'followers' | 'following'

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: kind == 'followers' ? 'Followers' : 'Following',
      empty: EmptyView(
        icon: Icons.people_outline,
        title: kind == 'followers' ? 'No followers yet' : 'Not following anyone',
        body: kind == 'followers'
            ? 'Publish verified reports to grow an audience.'
            : 'Find correspondents in places you care about.',
      ),
      child: const SizedBox.shrink(),
    );
  }
}

/// Edit profile — form surface. Input is preserved on failed submits
/// (draft stays in fields; error banner + retry per UX rules).
class EditProfileScreen extends StatelessWidget {
  const EditProfileScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Edit profile',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          const TextField(decoration: InputDecoration(labelText: 'Display name')),
          const SizedBox(height: AppSpacing.s5),
          const TextField(decoration: InputDecoration(labelText: 'Username (@handle)')),
          const SizedBox(height: AppSpacing.s5),
          const TextField(
            decoration: InputDecoration(labelText: 'Bio'),
            maxLines: 3,
          ),
          const SizedBox(height: AppSpacing.s5),
          const TextField(decoration: InputDecoration(labelText: 'Home location')),
          const SizedBox(height: AppSpacing.s6),
          ElevatedButton(
            onPressed: () => context.pop(),
            child: const Text('Save changes'),
          ),
        ],
      ),
    );
  }
}
