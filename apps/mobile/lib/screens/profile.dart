import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/api.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/tokens.dart';

/// Own profile — real /v1/users/me data, stats, edit + followers/following.
class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key});

  String _initials(String? name) {
    if (name == null || name.isEmpty) return '?';
    final parts = name.trim().split(RegExp(r'\s+'));
    return parts.take(2).map((p) => p[0].toUpperCase()).join();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ListenableBuilder(
      listenable: AuthState.instance,
      builder: (context, _) {
        final me = AuthState.instance.me;
        final profile = me?['profile'] as Map<String, dynamic>?;
        if (me == null) {
          return ScreenScaffold(
            title: 'Profile',
            child: Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const EmptyView(
                    icon: Icons.person_outline,
                    title: 'Not signed in',
                    body: 'Sign in to see your profile and reports.',
                  ),
                  ElevatedButton(
                    onPressed: () => context.push(AppRoutes.authWelcome),
                    child: const Text('Sign in'),
                  ),
                ],
              ),
            ),
          );
        }
        final displayName = profile?['displayName'] as String? ?? me['handle'] as String?;
        final country = profile?['country'] as Map<String, dynamic>?;
        final locality = profile?['homeLocality'] as Map<String, dynamic>?;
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
                    child: Text(_initials(displayName),
                        style: AppTypography.titleScreen.copyWith(color: scheme.primary)),
                  ),
                  const SizedBox(width: AppSpacing.s5),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(displayName ?? '', style: AppTypography.titleSection),
                        Text('@${me['handle']}',
                            style: AppTypography.meta.copyWith(color: scheme.onSurfaceVariant)),
                        if (country != null || locality != null) ...[
                          const SizedBox(height: AppSpacing.s2),
                          LocationPill(
                            countryCode: (country?['iso2'] as String?) ?? '',
                            label: (locality?['name'] as String?) ?? (country?['name'] as String? ?? ''),
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: AppSpacing.s5),
              Row(
                children: [
                  _stat('${profile?['reportCount'] ?? 0}', 'Reports'),
                  _stat('${profile?['followerCount'] ?? 0}', 'Followers',
                      onTap: () => context.push(AppRoutes.followers)),
                  _stat('${profile?['followingCount'] ?? 0}', 'Following',
                      onTap: () => context.push(AppRoutes.following)),
                  _stat(
                    profile?['residencyVerified'] == true
                        ? '✓ ${profile?['residencyLevel']}'
                        : '${profile?['residencyLevel'] ?? '—'}',
                    'Residency',
                  ),
                ],
              ),
              const SizedBox(height: AppSpacing.s4),
              Text(
                '${me['emailVerifiedAt'] != null ? '✓ Email verified' : 'Email unverified'} · '
                '${me['phoneVerifiedAt'] != null ? '✓ Phone verified' : 'Phone unverified'}',
                style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant),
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
              const SizedBox(height: AppSpacing.s5),
              TextButton(
                onPressed: () async {
                  await AuthState.instance.logout();
                  if (context.mounted) context.go(AppRoutes.authWelcome);
                },
                child: const Text('Sign out'),
              ),
            ],
          ),
        );
      },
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

/// Public profile — real user fetch by handle + follow/block actions.
class PublicProfileScreen extends StatefulWidget {
  const PublicProfileScreen({super.key, required this.userId});

  final String userId; // route param is the handle

  @override
  State<PublicProfileScreen> createState() => _PublicProfileScreenState();
}

class _PublicProfileScreenState extends State<PublicProfileScreen> {
  Map<String, dynamic>? _user;
  Map<String, dynamic>? _rel;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final res = await AuthState.instance
        .call('GET', '/v1/users/${widget.userId}', auth: false);
    if (!mounted) return;
    if (!res.ok) {
      setState(() => _error = res.error ?? 'User not found');
      return;
    }
    final user = res.data;
    setState(() => _user = user);
    final id = user?['id'] as String?;
    if (id != null && AuthState.instance.signedIn) {
      final rel = await AuthState.instance.call('GET', '/v1/social/relationship/$id');
      if (mounted && rel.ok) setState(() => _rel = rel.data);
    }
  }

  Future<void> _toggleFollow() async {
    final id = _user?['id'] as String?;
    if (id == null) return;
    final following = _rel?['following'] == true;
    final res = await AuthState.instance
        .call(following ? 'DELETE' : 'POST', '/v1/social/follow/$id');
    if (!mounted) return;
    if (res.ok) {
      setState(() => _rel = {...?_rel, 'following': !following});
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(following
            ? 'Unfollowed @${widget.userId}'
            : 'Following @${widget.userId}'),
      ));
    } else {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(res.error ?? 'Failed')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final u = _user;
    final p = u?['profile'] as Map<String, dynamic>?;
    final country = p?['country'] as Map<String, dynamic>?;
    return ScreenScaffold(
      title: '@${widget.userId}',
      phase: _error != null
          ? ScreenPhase.error
          : u == null
              ? ScreenPhase.loading
              : ScreenPhase.ready,
      errorMessage: _error,
      onRetry: _load,
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          ProfileCard(
            name: p?['displayName'] as String? ?? widget.userId,
            handle: widget.userId,
            meta: [
              if (country?['name'] != null) country!['name'] as String,
              '${p?['reportCount'] ?? 0} reports',
            ].join(' · '),
            verified: p?['residencyVerified'] == true,
            trailing: ElevatedButton(
              onPressed: _toggleFollow,
              child: Text(_rel?['following'] == true ? 'Following' : 'Follow'),
            ),
          ),
          if (p?['bio'] != null) ...[
            const SizedBox(height: AppSpacing.s4),
            Text(p!['bio'] as String,
                style: AppTypography.body.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant)),
          ],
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

/// Followers / Following lists — real API.
class FollowListScreen extends StatefulWidget {
  const FollowListScreen({super.key, required this.kind});

  final String kind; // 'followers' | 'following'

  @override
  State<FollowListScreen> createState() => _FollowListScreenState();
}

class _FollowListScreenState extends State<FollowListScreen> {
  List<dynamic>? _items;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final res = await AuthState.instance.call('GET', '/v1/social/${widget.kind}');
    if (!mounted) return;
    setState(() => _items = (res.data?['items'] as List?) ?? []);
  }

  @override
  Widget build(BuildContext context) {
    final loaded = _items;
    return ScreenScaffold(
      title: widget.kind == 'followers' ? 'Followers' : 'Following',
      phase: loaded == null ? ScreenPhase.loading : ScreenPhase.ready,
      empty: (loaded != null && loaded.isEmpty)
          ? EmptyView(
              icon: Icons.people_outline,
              title: widget.kind == 'followers' ? 'No followers yet' : 'Not following anyone',
              body: widget.kind == 'followers'
                  ? 'Publish verified reports to grow an audience.'
                  : 'Find correspondents in places you care about.',
            )
          : null,
      child: ListView.builder(
        itemCount: loaded?.length ?? 0,
        itemBuilder: (_, i) {
          final edge = loaded![i] as Map<String, dynamic>;
          final u = (widget.kind == 'followers' ? edge['follower'] : edge['followed'])
              as Map<String, dynamic>;
          final p = u['profile'] as Map<String, dynamic>?;
          return ListTile(
            leading: CircleAvatar(
              child: Text((p?['displayName'] as String? ?? u['handle'] as String)[0].toUpperCase()),
            ),
            title: Text(p?['displayName'] as String? ?? u['handle'] as String),
            subtitle: Text('@${u['handle']}'),
            onTap: () => context.push('${AppRoutes.publicProfile}/${u['handle']}'),
          );
        },
      ),
    );
  }
}

/// Edit profile — real PATCH; draft preserved on failed submits.
class EditProfileScreen extends StatefulWidget {
  const EditProfileScreen({super.key});

  @override
  State<EditProfileScreen> createState() => _EditProfileScreenState();
}

class _EditProfileScreenState extends State<EditProfileScreen> {
  late final TextEditingController _displayName;
  late final TextEditingController _bio;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final p = AuthState.instance.me?['profile'] as Map<String, dynamic>?;
    _displayName = TextEditingController(text: p?['displayName'] as String? ?? '');
    _bio = TextEditingController(text: p?['bio'] as String? ?? '');
  }

  @override
  void dispose() {
    _displayName.dispose();
    _bio.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    final res = await AuthState.instance.call('PATCH', '/v1/users/me', body: {
      'displayName': _displayName.text.trim(),
      'bio': _bio.text.trim(),
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (res.ok) {
      await AuthState.instance.refreshMe();
      if (mounted) context.pop();
    } else {
      setState(() => _error = res.error); // draft preserved in fields
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ScreenScaffold(
      title: 'Edit profile',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          TextField(
            controller: _displayName,
            decoration: const InputDecoration(labelText: 'Display name'),
          ),
          const SizedBox(height: AppSpacing.s5),
          TextField(
            controller: _bio,
            decoration: const InputDecoration(labelText: 'Bio'),
            maxLines: 3,
          ),
          if (_error != null) ...[
            const SizedBox(height: AppSpacing.s4),
            Text(_error!, style: TextStyle(color: scheme.error)),
          ],
          const SizedBox(height: AppSpacing.s6),
          ElevatedButton(
            onPressed: _busy ? null : _save,
            child: Text(_busy ? 'Saving…' : 'Save changes'),
          ),
        ],
      ),
    );
  }
}
