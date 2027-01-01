import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/api.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/tokens.dart';

String _relTimePub(String? iso) {
  if (iso == null || iso.isEmpty) return '';
  final at = DateTime.tryParse(iso);
  if (at == null) return '';
  final s = DateTime.now().difference(at).inSeconds.clamp(0, 1 << 31);
  if (s < 60) return '${s}s ago';
  if (s < 3600) return '${s ~/ 60}m ago';
  if (s < 86400) return '${s ~/ 3600}h ago';
  return '${s ~/ 86400}d ago';
}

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
              const _CommunitySection(),
              const SizedBox(height: AppSpacing.s6),
              _MyReportsSection(handle: me['handle'] as String),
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

/// Contributions + achievements (Prompt 08) — real counts, verified kept
/// honest and separate, milestones that never reward raw volume.
class _CommunitySection extends StatefulWidget {
  const _CommunitySection();

  @override
  State<_CommunitySection> createState() => _CommunitySectionState();
}

class _CommunitySectionState extends State<_CommunitySection> {
  Map<String, dynamic>? _contrib;
  List<dynamic> _achievements = const [];

  @override
  void initState() {
    super.initState();
    Future.wait([
      AuthState.instance.call('GET', '/v1/community/contributions'),
      AuthState.instance.call('GET', '/v1/community/achievements'),
    ]).then((r) {
      if (!mounted) return;
      setState(() {
        if (r[0].ok) _contrib = r[0].data as Map<String, dynamic>?;
        if (r[1].ok) {
          _achievements = (r[1].data?['items'] as List?) ?? const [];
        }
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final c = _contrib;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (c != null) ...[
          Text('YOUR CONTRIBUTIONS', style: AppTypography.overline),
          const SizedBox(height: AppSpacing.s3),
          Wrap(
            spacing: AppSpacing.s5,
            runSpacing: AppSpacing.s3,
            children: [
              _cstat('${c['reports'] ?? 0}', 'reports'),
              _cstat('${c['verifiedReports'] ?? 0}', 'verified'),
              _cstat('${c['evidence'] ?? 0}', 'evidence'),
              _cstat('${c['updates'] ?? 0}', 'updates'),
              _cstat('${c['confirmations'] ?? 0}', 'confirmations'),
              _cstat('${c['missionsContributed'] ?? 0}', 'missions'),
            ],
          ),
          if ((c['areas'] as List? ?? const []).isNotEmpty) ...[
            const SizedBox(height: AppSpacing.s3),
            Text(
              'You\u2019ve reported from: '
              '${(c['areas'] as List).map((a) => '${a['name']} (${a['reports']})').join(' · ')}',
              style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant),
            ),
          ],
          const SizedBox(height: AppSpacing.s5),
        ],
        if (_achievements.isNotEmpty) ...[
          Text('ACHIEVEMENTS', style: AppTypography.overline),
          const SizedBox(height: AppSpacing.s3),
          for (final a in _achievements)
            Padding(
              padding: const EdgeInsets.only(bottom: AppSpacing.s3),
              child: Opacity(
                opacity: a['unlocked'] == true ? 1 : 0.55,
                child: Row(
                  children: [
                    Text(a['icon'] as String? ?? '🏅',
                        style: const TextStyle(fontSize: 22)),
                    const SizedBox(width: AppSpacing.s3),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(a['title'] as String? ?? '',
                              style: AppTypography.titleCard),
                          Text(a['blurb'] as String? ?? '',
                              style: AppTypography.caption.copyWith(
                                  color: scheme.onSurfaceVariant)),
                        ],
                      ),
                    ),
                    Text(
                      a['unlocked'] == true
                          ? 'Unlocked'
                          : '${a['progress']} of ${a['target']}',
                      style: AppTypography.caption.copyWith(color: scheme.primary),
                    ),
                  ],
                ),
              ),
            ),
        ],
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: const Icon(Icons.radar),
          title: const Text('Around You'),
          subtitle: const Text('Local reports near the places you care about'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => context.push(AppRoutes.around),
        ),
        // Nested under Around You — same surface, your home scope.
        Padding(
          padding: const EdgeInsets.only(left: 28),
          child: ListTile(
            dense: true,
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.home_outlined, size: 20),
            title: const Text('My area'),
            subtitle: const Text('Your neighbourhood, at a glance'),
            trailing: const Icon(Icons.chevron_right, size: 18),
            onTap: () => context.push('${AppRoutes.around}?mode=NEIGHBOURHOOD'),
          ),
        ),
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: const Icon(Icons.crisis_alert_outlined),
          title: const Text('Incident Rooms'),
          subtitle: const Text('Follow developing situations in one place'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => context.push(AppRoutes.incidents),
        ),
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: const Icon(Icons.newspaper_rounded),
          title: const Text('Your Briefing'),
          subtitle: const Text('A personal daily digest of what you follow'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => context.push(AppRoutes.briefing),
        ),
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: const Icon(Icons.school_outlined),
          title: const Text('Help & Learn'),
          subtitle: const Text('Guides and simulated examples'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => context.push(AppRoutes.learn),
        ),
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: const Icon(Icons.emoji_flags_outlined),
          title: const Text('Community missions'),
          subtitle: const Text('Report what\u2019s needed where you are'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => context.push(AppRoutes.missions),
        ),
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: const Icon(Icons.bookmark_added_outlined),
          title: const Text('Places you follow'),
          subtitle: const Text('Manage watched places and alerts'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => context.push(AppRoutes.watchlist),
        ),
      ],
    );
  }

  Widget _cstat(String value, String label) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(value, style: AppTypography.statSmall),
        Text(label, style: AppTypography.caption),
      ],
    );
  }
}

/// Own reports — the signed-in user's published intel, same cards as the
/// public profile (backed by the public reports endpoint).
class _MyReportsSection extends StatefulWidget {
  const _MyReportsSection({required this.handle});

  final String handle;

  @override
  State<_MyReportsSection> createState() => _MyReportsSectionState();
}

class _MyReportsSectionState extends State<_MyReportsSection> {
  List<Map<String, dynamic>> _reports = [];
  String? _cursor;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final res = await AuthState.instance.call(
      'GET',
      '/v1/users/${widget.handle}/reports${_cursor != null ? '?cursor=$_cursor' : ''}',
    );
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (res.ok) {
        _reports = [
          ..._reports,
          ...((res.data?['items'] as List?) ?? []).cast<Map<String, dynamic>>(),
        ];
        _cursor = res.data?['nextCursor'] as String?;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final me = AuthState.instance.me;
    final p = me?['profile'] as Map<String, dynamic>?;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('Your reports', style: AppTypography.titleCard),
        const SizedBox(height: AppSpacing.s3),
        if (_reports.isEmpty && !_loading)
          const EmptyView(
            icon: Icons.article_outlined,
            title: 'No reports yet',
            body: 'Your published reports will appear here.',
          ),
        for (final r in _reports)
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.s4),
            child: IntelCard(
              locationHeader: LocationHeader(
                countryCode: ((r['country'] as Map?)?['iso2'] ?? 'UN') as String,
                country: ((r['country'] as Map?)?['name'] ?? 'Unknown') as String,
                region: (r['adminArea'] as Map?)?['name'] as String?,
                locality: (r['locality'] as Map?)?['name'] as String?,
                categoryLabel: (r['category'] as Map?)?['label'] as String?,
                categoryKey: (r['category'] as Map?)?['key'] as String?,
              ),
              author: (p?['displayName'] as String?) ?? '@${widget.handle}',
              relativeTime: _relTimePub((r['publishedAt'] ?? r['createdAt']) as String?),
              title: r['title'] as String?,
              description: (r['description'] ?? '') as String,
              verificationStatus: (r['verificationStatus'] as String?)?.toLowerCase(),
              incidentStatus: (r['incidentStatus'] as String?)?.toLowerCase(),
              stats:
                  '✓ ${(r['_count'] as Map?)?['confirmations'] ?? 0} confirmations · 💬 ${(r['_count'] as Map?)?['comments'] ?? 0}',
              onTap: () => context.push('/intel/${r['publicRef'] ?? r['id']}'),
            ),
          ),
        if (_loading)
          const Padding(
            padding: EdgeInsets.all(AppSpacing.s4),
            child: Center(child: CircularProgressIndicator()),
          ),
        if (_cursor != null && !_loading)
          TextButton(onPressed: _load, child: const Text('Load more')),
      ],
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
  List<Map<String, dynamic>> _reports = [];
  String? _reportsCursor;
  bool _reportsLoading = false;
  String? _error;

  static const _residencyLabel = {
    'TOURIST': 'Tourist', 'RESIDENT': 'Resident', 'CITIZEN': 'Citizen', 'DIPLOMAT': 'Diplomat',
  };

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
    _loadReports();
    final id = user?['id'] as String?;
    if (id != null && AuthState.instance.signedIn) {
      final rel = await AuthState.instance.call('GET', '/v1/social/relationship/$id');
      if (mounted && rel.ok) setState(() => _rel = rel.data);
    }
  }

  Future<void> _loadReports() async {
    setState(() => _reportsLoading = true);
    final res = await AuthState.instance.call(
      'GET',
      '/v1/users/${widget.userId}/reports${_reportsCursor != null ? '?cursor=$_reportsCursor' : ''}',
      auth: false,
    );
    if (!mounted) return;
    setState(() {
      _reportsLoading = false;
      if (res.ok) {
        _reports = [
          ..._reports,
          ...((res.data?['items'] as List?) ?? []).cast<Map<String, dynamic>>(),
        ];
        _reportsCursor = res.data?['nextCursor'] as String?;
      }
    });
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

  Future<void> _toggleBlock() async {
    final id = _user?['id'] as String?;
    if (id == null) return;
    final blocked = _rel?['blocked'] == true;
    final res = await AuthState.instance
        .call(blocked ? 'DELETE' : 'POST', '/v1/social/block/$id');
    if (!mounted) return;
    if (res.ok) {
      setState(() => _rel = {...?_rel, 'blocked': !blocked, if (!blocked) 'following': false});
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(blocked ? 'Unblocked' : "Blocked — you won't see each other's content."),
      ));
    }
  }

  String _memberSince() {
    final raw = _user?['createdAt'] as String?;
    if (raw == null) return '';
    final d = DateTime.tryParse(raw);
    if (d == null) return '';
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return '${months[d.month - 1]} ${d.year}';
  }

  Widget _stat(String value, String label, ColorScheme scheme) => Expanded(
        child: Column(children: [
          Text(value, style: AppTypography.titleCard),
          Text(label,
              style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant)),
        ]),
      );

  Widget _aboutRow(IconData icon, String label, String value, ColorScheme scheme) => Padding(
        padding: const EdgeInsets.only(bottom: AppSpacing.s3),
        child: Row(children: [
          Icon(icon, size: 15, color: scheme.onSurfaceVariant),
          const SizedBox(width: AppSpacing.s3),
          SizedBox(
            width: 86,
            child: Text(label, style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant)),
          ),
          Expanded(child: Text(value, style: AppTypography.bodySmall)),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final u = _user;
    final p = u?['profile'] as Map<String, dynamic>?;
    final country = p?['country'] as Map<String, dynamic>?;
    final home = p?['homeLocality'] as Map<String, dynamic>?;
    final residency = p?['residencyLevel'] as String?;
    final isDiplomat = residency == 'DIPLOMAT';
    final place = (home?['name'] ?? country?['name']) as String?;
    final signedIn = AuthState.instance.signedIn;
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
          // ---- hero ----
          Card(
            child: Padding(
              padding: const EdgeInsets.all(AppSpacing.s5),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    CircleAvatar(
                      radius: 34,
                      backgroundColor: scheme.primary.withValues(alpha: 0.15),
                      child: Text(
                        (p?['displayName'] as String? ?? widget.userId)[0].toUpperCase(),
                        style: AppTypography.titleScreen.copyWith(color: scheme.primary),
                      ),
                    ),
                    const SizedBox(width: AppSpacing.s4),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(children: [
                            Flexible(
                              child: Text(p?['displayName'] as String? ?? widget.userId,
                                  style: AppTypography.titleCard, overflow: TextOverflow.ellipsis),
                            ),
                            if (p?['isVerified'] == true) ...[
                              const SizedBox(width: 4),
                              Icon(Icons.verified, size: 15, color: scheme.primary),
                            ],
                          ]),
                          Text('@${u?['handle'] ?? widget.userId}', style: AppTypography.caption),
                          const SizedBox(height: AppSpacing.s2),
                          Wrap(spacing: AppSpacing.s2, runSpacing: AppSpacing.s2, children: [
                            if (place != null)
                              Chip(
                                visualDensity: VisualDensity.compact,
                                avatar: const Icon(Icons.place_outlined, size: 14),
                                label: Text(place, style: AppTypography.caption),
                              ),
                            if (isDiplomat)
                              Chip(
                                visualDensity: VisualDensity.compact,
                                avatar: Icon(Icons.public, size: 14, color: scheme.primary),
                                label: Text('Diplomat',
                                    style: AppTypography.caption.copyWith(
                                        color: scheme.primary, fontWeight: FontWeight.w600)),
                                side: BorderSide(color: scheme.primary.withValues(alpha: 0.4)),
                              )
                            else if (residency != null && residency != 'UNDECLARED')
                              Chip(
                                visualDensity: VisualDensity.compact,
                                label: Text(_residencyLabel[residency] ?? residency,
                                    style: AppTypography.caption),
                              ),
                          ]),
                        ],
                      ),
                    ),
                    if (signedIn)
                      PopupMenuButton<String>(
                        icon: const Icon(Icons.more_vert, size: 18),
                        onSelected: (v) => v == 'block' ? _toggleBlock() : null,
                        itemBuilder: (_) => [
                          PopupMenuItem(
                            value: 'block',
                            child: Text(_rel?['blocked'] == true ? 'Unblock' : 'Block'),
                          ),
                        ],
                      ),
                  ]),
                  if (p?['bio'] != null) ...[
                    const SizedBox(height: AppSpacing.s3),
                    Text(p!['bio'] as String,
                        style: AppTypography.bodySmall
                            .copyWith(color: scheme.onSurfaceVariant)),
                  ],
                  const SizedBox(height: AppSpacing.s4),
                  if (signedIn)
                    SizedBox(
                      width: double.infinity,
                      child: FilledButton.tonal(
                        onPressed: _toggleFollow,
                        child: Text(_rel?['following'] == true
                            ? 'Following'
                            : _rel?['followedBy'] == true
                                ? 'Follow back'
                                : 'Follow'),
                      ),
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(height: AppSpacing.s4),
          // ---- stats ----
          Card(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: AppSpacing.s4),
              child: Row(children: [
                _stat('${p?['reportCount'] ?? _reports.length}', 'Reports', scheme),
                _stat('${p?['followerCount'] ?? 0}', 'Followers', scheme),
                _stat('${p?['followingCount'] ?? 0}', 'Following', scheme),
              ]),
            ),
          ),
          const SizedBox(height: AppSpacing.s4),
          // ---- about ----
          Card(
            child: Padding(
              padding: const EdgeInsets.all(AppSpacing.s5),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('About', style: AppTypography.titleCard),
                  const SizedBox(height: AppSpacing.s3),
                  _aboutRow(Icons.place_outlined, 'Location', place ?? 'Not shared', scheme),
                  _aboutRow(
                    Icons.public,
                    'Residency',
                    isDiplomat
                        ? 'Diplomat — accredited coverage across all regions'
                        : (_residencyLabel[residency] ?? 'Not shared') +
                            (p?['residencyVerified'] == true ? ' · verified' : ''),
                    scheme,
                  ),
                  _aboutRow(
                    Icons.people_outline,
                    'Status',
                    p?['isVerified'] == true ? 'Verified member' : 'Community member',
                    scheme,
                  ),
                  _aboutRow(Icons.schedule, 'Member since', _memberSince(), scheme),
                ],
              ),
            ),
          ),
          const SizedBox(height: AppSpacing.s6),
          // ---- reports ----
          Text('Reports', style: AppTypography.titleCard),
          const SizedBox(height: AppSpacing.s3),
          if (_reports.isEmpty && !_reportsLoading)
            Text('No public reports yet.', style: AppTypography.caption),
          for (final r in _reports)
            Padding(
              padding: const EdgeInsets.only(bottom: AppSpacing.s4),
              child: IntelCard(
                locationHeader: LocationHeader(
                  countryCode: ((r['country'] as Map?)?['iso2'] ?? 'UN') as String,
                  country: ((r['country'] as Map?)?['name'] ?? 'Unknown') as String,
                  region: (r['adminArea'] as Map?)?['name'] as String?,
                  locality: (r['locality'] as Map?)?['name'] as String?,
                  categoryLabel: (r['category'] as Map?)?['label'] as String?,
                  categoryKey: (r['category'] as Map?)?['key'] as String?,
                ),
                author: (p?['displayName'] as String?) ?? '@${_user?['handle'] ?? ''}',
                relativeTime: _relTimePub((r['publishedAt'] ?? r['createdAt']) as String?),
                title: r['title'] as String?,
                description: (r['description'] ?? '') as String,
                verificationStatus:
                    (r['verificationStatus'] as String?)?.toLowerCase(),
                incidentStatus: (r['incidentStatus'] as String?)?.toLowerCase(),
                stats:
                    '✓ ${(r['_count'] as Map?)?['confirmations'] ?? 0} confirmations · 💬 ${(r['_count'] as Map?)?['comments'] ?? 0}',
                onTap: () => context.push('/intel/${r['publicRef'] ?? r['id']}'),
              ),
            ),
          if (_reportsLoading)
            const Padding(
              padding: EdgeInsets.all(AppSpacing.s4),
              child: Center(child: CircularProgressIndicator()),
            ),
          if (_reportsCursor != null && !_reportsLoading)
            TextButton(onPressed: _loadReports, child: const Text('Load more')),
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
