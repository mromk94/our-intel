import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../app/api.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/tokens.dart';

String _relTime(String? iso) {
  if (iso == null || iso.isEmpty) return '';
  final at = DateTime.tryParse(iso);
  if (at == null) return '';
  final s = DateTime.now().difference(at).inSeconds.clamp(0, 1 << 31);
  if (s < 60) return '${s}s ago';
  if (s < 3600) return '${s ~/ 60}m ago';
  if (s < 86400) return '${s ~/ 3600}h ago';
  return '${s ~/ 86400}d ago';
}

/// Search — entry surface: field + recent + trending places.
class SearchScreen extends StatelessWidget {
  const SearchScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Search',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          TextField(
            autofocus: true,
            decoration: const InputDecoration(
              prefixIcon: Icon(Icons.search),
              hintText: 'Reports, places, people…',
            ),
            onSubmitted: (q) =>
                q.trim().isNotEmpty ? context.push(AppRoutes.searchResults(q)) : null,
          ),
          const SizedBox(height: AppSpacing.s6),
          Text('TRENDING PLACES', style: AppTypography.overline),
          const SizedBox(height: AppSpacing.s3),
          const Wrap(
            spacing: AppSpacing.s3,
            runSpacing: AppSpacing.s3,
            children: [
              LocationPill(countryCode: 'NG', label: 'Nigeria · Lagos'),
              LocationPill(countryCode: 'BR', label: 'Brazil · São Paulo'),
              LocationPill(countryCode: 'IN', label: 'India · Mumbai'),
            ],
          ),
        ],
      ),
    );
  }
}

/// Search results — tabbed: Reports / People / Places, backed by /v1/search
/// with the same NL interpretation the web surface shows.
class SearchResultsScreen extends StatefulWidget {
  const SearchResultsScreen({super.key, required this.query});

  final String query;

  @override
  State<SearchResultsScreen> createState() => _SearchResultsScreenState();
}

class _SearchResultsScreenState extends State<SearchResultsScreen> {
  Map<String, dynamic>? _result;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final r = await AuthState.instance
        .call('GET', '/v1/search?q=${Uri.encodeQueryComponent(widget.query)}');
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (r.ok) {
        _result = r.data as Map<String, dynamic>?;
      } else {
        _error = r.error;
      }
    });
  }

  List<dynamic> get _reports => (_result?['reports'] as List?) ?? const [];
  List<dynamic> get _people => (_result?['people'] as List?) ?? const [];
  List<dynamic> get _places => (_result?['places'] as List?) ?? const [];

  @override
  Widget build(BuildContext context) {
    final parsed = _result?['parsed'] as Map<String, dynamic>?;
    final interpreted = <String>[
      if (parsed?['resolvedPlace'] != null)
        '📍 ${(parsed!['resolvedPlace'] as Map)['name']}',
      if (parsed?['temporal'] != null) '🕒 ${parsed!['temporal']}',
      if ((parsed?['keywords'] as String?)?.isNotEmpty ?? false)
        '🔎 “${parsed!['keywords']}”',
    ];

    return DefaultTabController(
      length: 3,
      child: ScreenScaffold(
        title: '“${widget.query}”',
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (interpreted.isNotEmpty)
              Padding(
                padding: const EdgeInsets.fromLTRB(
                    AppSpacing.s5, AppSpacing.s2, AppSpacing.s5, 0),
                child: Text('Understood: ${interpreted.join(' · ')}',
                    style: AppTypography.caption),
              ),
            const TabBar(
                tabs: [Tab(text: 'Reports'), Tab(text: 'People'), Tab(text: 'Places')]),
            Expanded(
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : _error != null
                      ? EmptyView(
                          icon: Icons.error_outline,
                          title: 'Search unavailable',
                          body: _error!,
                        )
                      : TabBarView(
                          children: [
                            _reports.isEmpty
                                ? const EmptyView(
                                    icon: Icons.search_off,
                                    title: 'No reports match',
                                    body: 'Try broader keywords or another place.',
                                  )
                                : ListView.separated(
                                    padding: const EdgeInsets.all(AppSpacing.s5),
                                    itemCount: _reports.length,
                                    separatorBuilder: (_, __) =>
                                        const SizedBox(height: AppSpacing.s4),
                                    itemBuilder: (context, i) {
                                      final r =
                                          _reports[i] as Map<String, dynamic>;
                                      final cat = r['category'] as Map?;
                                      final country = r['country'] as Map?;
                                      final counts = r['_count'] as Map?;
                                      return IntelCard(
                                        locationHeader: LocationHeader(
                                          countryCode:
                                              (country?['iso2'] as String?) ??
                                                  'UN',
                                          country:
                                              (country?['name'] as String?) ??
                                                  'Unknown',
                                          region: (r['adminArea']
                                              as Map?)?['name'] as String?,
                                          locality: (r['locality']
                                              as Map?)?['name'] as String?,
                                          categoryLabel:
                                              cat?['label'] as String?,
                                          categoryKey: cat?['key'] as String?,
                                        ),
                                        title: r['title'] as String?,
                                        description:
                                            (r['description'] as String?) ?? '',
                                        author:
                                            (r['author'] as Map?)?['handle']
                                                as String?,
                                        relativeTime: _relTime(
                                            (r['publishedAt'] ??
                                                    r['createdAt'])
                                                as String?),
                                        verificationStatus:
                                            r['verificationStatus'] as String?,
                                        incidentStatus:
                                            r['incidentStatus'] as String?,
                                        stats:
                                            '✓ ${counts?['confirmations'] ?? 0} · 💬 ${counts?['comments'] ?? 0}',
                                        onTap: () => context.push(
                                            AppRoutes.intel(r['id'] as String)),
                                      );
                                    },
                                  ),
                            _people.isEmpty
                                ? const EmptyView(
                                    icon: Icons.people_outline,
                                    title: 'No people found',
                                    body: 'Search matches handles and display names.',
                                  )
                                : ListView(
                                    padding: const EdgeInsets.all(AppSpacing.s5),
                                    children: [
                                      for (final u in _people)
                                        ProfileCard(
                                          name: ((u['profile'] as Map?)?[
                                                      'displayName']
                                                  as String?) ??
                                              '@${u['handle']}',
                                          handle: u['handle'] as String,
                                          verified: ((u['profile'] as Map?)?[
                                                  'isVerified'] as bool?) ??
                                              false,
                                          onTap: () => context.push(
                                              AppRoutes.publicProfile(
                                                  u['handle'] as String)),
                                        ),
                                    ],
                                  ),
                            _places.isEmpty
                                ? const EmptyView(
                                    icon: Icons.place_outlined,
                                    title: 'No places found',
                                    body: 'Try a broader name — search covers areas the geography layer knows.',
                                  )
                                : ListView(
                                    padding: const EdgeInsets.all(AppSpacing.s5),
                                    children: [
                                      for (final p in _places)
                                        ListTile(
                                          contentPadding: EdgeInsets.zero,
                                          leading: const Icon(Icons.place_outlined),
                                          title: Text(p['name'] as String,
                                              style: AppTypography.titleCard),
                                          subtitle: Text(
                                            [
                                              p['kind'],
                                              (p['adminArea'] as Map?)?['name'],
                                              (p['country'] as Map?)?['name'],
                                            ].whereType<String>().join(' · '),
                                            style: AppTypography.caption,
                                          ),
                                          onTap: () => context.push(
                                              AppRoutes.searchResults(
                                                  p['name'] as String)),
                                        ),
                                    ],
                                  ),
                          ],
                        ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Trends — real ranked topics + Intel Pulse area summary (Prompt 11).
class TrendsScreen extends StatefulWidget {
  const TrendsScreen({super.key});

  @override
  State<TrendsScreen> createState() => _TrendsScreenState();
}

class _TrendsScreenState extends State<TrendsScreen> {
  List<dynamic> _trends = const [];
  Map<String, dynamic>? _pulse;
  Map<String, dynamic>? _summary;
  int _windowHours = 24;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final results = await Future.wait([
      AuthState.instance.call('GET', '/v1/trends?windowHours=$_windowHours'),
      AuthState.instance.call('GET', '/v1/pulse'),
    ]);
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (results[0].ok) {
        _trends = (results[0].data?['items'] as List?) ?? const [];
      }
      if (results[1].ok) _pulse = results[1].data as Map<String, dynamic>?;
    });
  }

  Future<void> _loadSummary() async {
    final r = await AuthState.instance.call('GET', '/v1/pulse/summary');
    if (r.ok && mounted) setState(() => _summary = r.data as Map<String, dynamic>?);
  }

  @override
  Widget build(BuildContext context) {
    final totals = _pulse?['totals'] as Map<String, dynamic>?;
    return ScreenScaffold(
      title: 'Trends',
      actions: [
        IconButton(
          icon: const Icon(Icons.live_tv_outlined),
          tooltip: 'Intel Live',
          onPressed: () => context.push(AppRoutes.live),
        ),
      ],
      child: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            if (totals != null)
              Padding(
                padding: const EdgeInsets.only(bottom: AppSpacing.s4),
                child: Text(
                  '${totals['reports']} reports · ${totals['verified']} verified · '
                  '${totals['corroborated']} corroborated · '
                  '${_pulse?['developingSituations'] ?? 0} developing worldwide',
                  style: AppTypography.caption,
                ),
              ),
            SegmentedButton<int>(
              segments: const [
                ButtonSegment(value: 24, label: Text('24h')),
                ButtonSegment(value: 72, label: Text('3d')),
                ButtonSegment(value: 168, label: Text('7d')),
              ],
              selected: {_windowHours},
              onSelectionChanged: (s) {
                _windowHours = s.first;
                _load();
              },
            ),
            const SizedBox(height: AppSpacing.s5),
            if (_loading)
              const Padding(
                padding: EdgeInsets.all(AppSpacing.s6),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (_trends.isEmpty)
              const EmptyView(
                icon: Icons.trending_up,
                title: 'No trends yet',
                body: 'Trending needs multiple independent reports in one area.',
              )
            else
              for (var i = 0; i < _trends.length; i++)
                Builder(builder: (context) {
                  final t = _trends[i] as Map<String, dynamic>;
                  return ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: Text('${i + 1}', style: AppTypography.titleScreen),
                    title: Text(t['topic'] as String? ?? 'General',
                        style: AppTypography.titleCard),
                    subtitle: Text(
                      '${t['area'] ?? t['country'] ?? 'Worldwide'} · '
                      '${t['reports']} reports from ${t['distinctAuthors']} sources'
                      '${(t['acceptedEvidence'] as int? ?? 0) > 0 ? ' · ${t['acceptedEvidence']} evidence' : ''}',
                      style: AppTypography.caption,
                    ),
                    trailing: Text('${t['freshReports']}↑',
                        style: AppTypography.statSmall),
                    onTap: () => context.push(
                        AppRoutes.searchResults(t['topic'] as String? ?? '')),
                  );
                }),
            const Divider(height: AppSpacing.s6),
            TextButton.icon(
              icon: const Icon(Icons.summarize_outlined, size: 18),
              label: Text(_summary == null
                  ? 'Generate Intel Pulse summary'
                  : 'Regenerate summary'),
              onPressed: _loadSummary,
            ),
            if (_summary != null) ...[
              for (final s in (_summary!['summary'] as List? ?? const []))
                Padding(
                  padding: const EdgeInsets.only(bottom: AppSpacing.s2),
                  child: Text(s as String, style: AppTypography.bodySmall),
                ),
              Text(
                'Generated ${_relTime(_summary!['generatedAt'] as String?)} — '
                'sources: ${(_summary!['sources'] as List? ?? const []).length}',
                style: AppTypography.caption,
              ),
              for (final l in (_summary!['limitations'] as List? ?? const []))
                Padding(
                  padding: const EdgeInsets.only(top: AppSpacing.s2),
                  child: Text('⚠ $l', style: AppTypography.caption),
                ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Intel Live discovery — live/breaking coverage (Prompt 16+, post-MVP shell).
class LiveDiscoveryScreen extends StatelessWidget {
  const LiveDiscoveryScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const ScreenScaffold(
      title: 'Intel Live',
      child: EmptyView(
        icon: Icons.live_tv_outlined,
        title: 'Nothing live right now',
        body: 'Live coverage of major developing events appears here. '
            'This surface is reserved — the Live feature ships post-MVP.',
      ),
    );
  }
}

/// Notifications — real /v1/notifications list + mark-read + push device
/// registration (dev token stored per-install).
class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  List<dynamic> _items = const [];
  int _unread = 0;
  bool _loading = true;

  static const _icons = {
    'REPORT_UPDATE': Icons.article_outlined,
    'CONFIRMATION': Icons.check_circle_outline,
    'COMMENT': Icons.chat_bubble_outline,
    'REPLY': Icons.reply,
    'FOLLOW': Icons.person_add_alt,
    'REACTION': Icons.thumb_up_alt_outlined,
    'REPOST': Icons.repeat,
    'VERIFICATION': Icons.verified_outlined,
    'LOCATION_ALERT': Icons.place_outlined,
    'TOPIC_ALERT': Icons.label_outline,
    'INCIDENT': Icons.warning_amber_outlined,
    'INCIDENT_RESOLVED': Icons.task_alt,
    'EMERGENCY': Icons.emergency_outlined,
    'SYSTEM': Icons.info_outline,
  };

  @override
  void initState() {
    super.initState();
    _registerDevice();
    _load();
  }

  /// Dev push registration — a per-install token exercises the PUSH channel
  /// end-to-end; real FCM/APNs tokens replace this on device builds.
  Future<void> _registerDevice() async {
    final prefs = await SharedPreferences.getInstance();
    var token = prefs.getString('oi_push_token');
    if (token == null) {
      token = 'dev-${DateTime.now().millisecondsSinceEpoch}-'
          '${prefs.hashCode.toRadixString(16)}';
      await prefs.setString('oi_push_token', token);
    }
    await AuthState.instance.call('POST', '/v1/notifications/devices',
        body: {'kind': 'android', 'pushToken': token});
  }

  Future<void> _load() async {
    final r = await AuthState.instance.call('GET', '/v1/notifications');
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (r.ok) {
        _items = (r.data?['items'] as List?) ?? const [];
        _unread = (r.data?['meta']?['unreadCount'] as int?) ?? 0;
      }
    });
  }

  Future<void> _open(Map<String, dynamic> n) async {
    if (n['readAt'] == null) {
      await AuthState.instance.call('POST', '/v1/notifications/${n['id']}/read');
      _load();
    }
    if (!mounted) return;
    if (n['targetType'] == 'REPORT' && n['targetId'] != null) {
      context.push(AppRoutes.intel(n['targetId'] as String));
    }
  }

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Notifications',
      actions: [
        if (_unread > 0)
          TextButton(
            onPressed: () async {
              await AuthState.instance.call('POST', '/v1/notifications/read-all');
              _load();
            },
            child: Text('Mark all ($_unread)', style: AppTypography.caption),
          ),
      ],
      empty: !_loading && _items.isEmpty
          ? const EmptyView(
              icon: Icons.notifications_none,
              title: 'All caught up',
              body: 'Report updates, confirmations and follows appear here.',
            )
          : null,
      child: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView.separated(
                padding: const EdgeInsets.all(AppSpacing.s5),
                itemCount: _items.length,
                separatorBuilder: (_, __) => const Divider(height: AppSpacing.s5),
                itemBuilder: (context, i) {
                  final n = _items[i] as Map<String, dynamic>;
                  final unread = n['readAt'] == null;
                  return ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: Icon(
                      _icons[n['kind']] ?? Icons.notifications_none,
                      size: 20,
                      color: Theme.of(context).colorScheme.primary,
                    ),
                    title: Text(
                      n['title'] as String? ?? '',
                      style: unread
                          ? AppTypography.bodySmall
                              .copyWith(fontWeight: FontWeight.w600)
                          : AppTypography.bodySmall,
                    ),
                    subtitle: n['body'] != null
                        ? Text(n['body'] as String, style: AppTypography.caption)
                        : null,
                    trailing: Text(_relTime(n['createdAt'] as String?),
                        style: AppTypography.caption),
                    onTap: () => _open(n),
                  );
                },
              ),
            ),
    );
  }
}

/// Messages — direct threads between users.
class MessagesScreen extends StatelessWidget {
  const MessagesScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const ScreenScaffold(
      title: 'Messages',
      child: EmptyView(
        icon: Icons.chat_bubble_outline,
        title: 'No conversations yet',
        body: 'Message correspondents directly — threads with field sources '
            'are private and encrypted at rest.',
      ),
    );
  }
}

/// Collections — saved reports (personal + followed-area collections).
class CollectionsScreen extends StatelessWidget {
  const CollectionsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Collections',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: const [
          _CollectionTile(name: 'Saved reports', count: 3, icon: Icons.bookmark_outline),
          _CollectionTile(name: 'Lagos election watch', count: 12, icon: Icons.folder_outlined),
        ],
      ),
    );
  }
}

class _CollectionTile extends StatelessWidget {
  const _CollectionTile({required this.name, required this.count, required this.icon});

  final String name;
  final int count;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: Icon(icon, color: Theme.of(context).colorScheme.primary),
      title: Text(name, style: AppTypography.titleCard),
      subtitle: Text('$count items', style: AppTypography.caption),
      trailing: const Icon(Icons.chevron_right),
      onTap: () => context.push(AppRoutes.searchResults(name)),
    );
  }
}
