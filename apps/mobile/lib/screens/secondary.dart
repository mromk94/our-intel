import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:video_player/video_player.dart';

import '../app/api.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/plain.dart';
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

/// Search — entry surface: field + recent searches + trending topics,
/// places with new reports, and topic browsing (all live data).
class SearchScreen extends StatefulWidget {
  const SearchScreen({super.key});

  @override
  State<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends State<SearchScreen> {
  static const _recentKey = 'oi_search_recent';
  static const _maxRecent = 8;

  List<String> _recent = const [];
  List<dynamic> _topics = const [];
  List<dynamic> _areas = const [];

  @override
  void initState() {
    super.initState();
    SharedPreferences.getInstance().then((p) {
      if (mounted) {
        setState(() => _recent = p.getStringList(_recentKey) ?? const []);
      }
    });
    Future.wait([
      AuthState.instance.call('GET', '/v1/trends'),
      AuthState.instance.call('GET', '/v1/pulse'),
    ]).then((results) {
      if (!mounted) return;
      setState(() {
        if (results[0].ok) {
          final seen = <String>{};
          _topics = ((results[0].data?['items'] as List?) ?? const [])
              .where((t) => seen.add(t['topic'] as String? ?? ''))
              .take(8)
              .toList();
        }
        if (results[1].ok) {
          _areas = ((results[1].data?['children'] as List?) ?? const [])
              .where((c) => ((c as Map)['reports'] as num? ?? 0) > 0)
              .take(8)
              .toList();
        }
      });
    });
  }

  Future<void> _saveRecent(String q) async {
    final next = [q, ..._recent.where((t) => t != q)].take(_maxRecent).toList();
    setState(() => _recent = next);
    final p = await SharedPreferences.getInstance();
    await p.setStringList(_recentKey, next);
  }

  void _go(BuildContext context, String q) {
    final term = q.trim();
    if (term.isEmpty) return;
    _saveRecent(term);
    context.push(AppRoutes.searchResults(term));
  }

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
            onSubmitted: (q) => _go(context, q),
          ),
          if (_recent.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.s6),
            Row(children: [
              Expanded(child: Text('RECENT SEARCHES', style: AppTypography.overline)),
              TextButton(
                onPressed: () async {
                  setState(() => _recent = const []);
                  (await SharedPreferences.getInstance()).remove(_recentKey);
                },
                child: const Text('Clear'),
              ),
            ]),
            Wrap(
              spacing: AppSpacing.s3,
              runSpacing: AppSpacing.s3,
              children: [
                for (final t in _recent)
                  ActionChip(
                    avatar: const Icon(Icons.history, size: 16),
                    label: Text(t),
                    onPressed: () => _go(context, t),
                  ),
              ],
            ),
          ],
          if (_topics.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.s6),
            Text('TRENDING TOPICS', style: AppTypography.overline),
            const SizedBox(height: AppSpacing.s3),
            Wrap(
              spacing: AppSpacing.s3,
              runSpacing: AppSpacing.s3,
              children: [
                for (final t in _topics)
                  ActionChip(
                    avatar: const Icon(Icons.trending_up, size: 16),
                    label: Text(t['topic'] as String? ?? 'General'),
                    onPressed: () => context.push(AppRoutes.topic(
                          (t['topic'] as String?) ?? 'Topic',
                          categoryId: t['categoryId'] as String?,
                          adminAreaId: t['areaId'] as String?,
                          countryId: t['countryId'] as String?,
                        )),
                  ),
              ],
            ),
          ],
          if (_areas.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.s6),
            Text('PLACES WITH NEW REPORTS', style: AppTypography.overline),
            const SizedBox(height: AppSpacing.s3),
            Wrap(
              spacing: AppSpacing.s3,
              runSpacing: AppSpacing.s3,
              children: [
                for (final a in _areas)
                  ActionChip(
                    avatar: const Icon(Icons.place_outlined, size: 16),
                    label: Text('${a['name']} · ${a['reports']}'),
                    onPressed: () =>
                        _go(context, a['name'] as String? ?? ''),
                  ),
              ],
            ),
          ],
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

/// Community missions — curated calls for reports, live progress.
class MissionsScreen extends StatefulWidget {
  const MissionsScreen({super.key});

  @override
  State<MissionsScreen> createState() => _MissionsScreenState();
}

class _MissionsScreenState extends State<MissionsScreen> {
  List<dynamic> _missions = const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final r = await AuthState.instance.call('GET', '/v1/community/missions');
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (r.ok) {
        _missions = (r.data?['items'] as List?) ?? const [];
      } else {
        _error = r.error;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ScreenScaffold(
      title: 'Missions',
      phase: _loading
          ? ScreenPhase.loading
          : _error != null
              ? ScreenPhase.error
              : ScreenPhase.ready,
      errorMessage: _error,
      onRetry: () { setState(() => _loading = true); _load(); },
      empty: (!_loading && _missions.isEmpty)
          ? const EmptyView(
              icon: Icons.emoji_flags_outlined,
              title: 'No missions right now',
              body: 'New community missions appear here — check back soon.',
            )
          : null,
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          for (final m in _missions) ...[
            Builder(builder: (_) {
              final reports = (m['reports'] as num?) ?? 0;
              final goal = (m['goal'] as num?) ?? 1;
              final done = reports >= goal;
              final cat = m['category'] as Map?;
              final days = m['endsAt'] != null
                  ? DateTime.parse(m['endsAt'] as String)
                      .difference(DateTime.now())
                      .inDays
                  : null;
              return Card(
                margin: const EdgeInsets.only(bottom: AppSpacing.s4),
                child: Padding(
                  padding: const EdgeInsets.all(AppSpacing.s4),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(m['title'] as String? ?? '',
                          style: AppTypography.titleCard),
                      const SizedBox(height: AppSpacing.s2),
                      Text(
                        [
                          cat?['label'],
                          m['place'] ?? 'Everywhere',
                          if (days != null) days <= 0 ? 'Ending soon' : '$days days left',
                        ].whereType<String>().join(' · '),
                        style: AppTypography.caption
                            .copyWith(color: scheme.onSurfaceVariant),
                      ),
                      const SizedBox(height: AppSpacing.s3),
                      Text(m['summary'] as String? ?? '',
                          style: AppTypography.bodySmall),
                      const SizedBox(height: AppSpacing.s4),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(3),
                        child: LinearProgressIndicator(
                          value: (reports / goal).clamp(0.0, 1.0),
                          minHeight: 6,
                        ),
                      ),
                      const SizedBox(height: AppSpacing.s2),
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              done
                                  ? '✓ Goal reached — keep them coming'
                                  : '$reports of $goal reports'
                                  '${(m['mine'] as num? ?? 0) > 0 ? ' · ${m['mine']} from you' : ''}',
                              style: AppTypography.caption,
                            ),
                          ),
                          TextButton(
                            onPressed: () => context.push(AppRoutes.compose),
                            child: const Text('Add a report'),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              );
            }),
          ],
        ],
      ),
    );
  }
}

/// Watched places — everything the viewer follows geographically, with
/// understandable alert controls.
class WatchlistScreen extends StatefulWidget {
  const WatchlistScreen({super.key});

  @override
  State<WatchlistScreen> createState() => _WatchlistScreenState();
}

class _WatchlistScreenState extends State<WatchlistScreen> {
  static const _freq = {
    'INSTANT': 'Straight away',
    'DIGEST': 'Digest',
    'MUTED': 'Off',
  };

  List<dynamic> _follows = const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final r = await AuthState.instance.call('GET', '/v1/social/geo/following');
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (r.ok) {
        _follows = (r.data as List?) ?? const [];
      } else {
        _error = r.error;
      }
    });
  }

  Map<String, dynamic>? _targetOf(Map<dynamic, dynamic> f) =>
      (f['target'] as Map?)?.cast<String, dynamic>();

  Future<void> _setFreq(Map<dynamic, dynamic> f, String freq) async {
    final t = _targetOf(f);
    if (t == null) return;
    await AuthState.instance.call(
      'PATCH',
      '/v1/social/geo/${f['targetType']}/${t['id']}/follow',
      body: {'frequency': freq},
    );
    _load();
  }

  Future<void> _unfollow(Map<dynamic, dynamic> f) async {
    final t = _targetOf(f);
    if (t == null) return;
    await AuthState.instance
        .call('DELETE', '/v1/social/geo/${f['targetType']}/${t['id']}/follow');
    _load();
  }

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Places you follow',
      phase: _loading
          ? ScreenPhase.loading
          : _error != null
              ? ScreenPhase.error
              : ScreenPhase.ready,
      errorMessage: _error,
      onRetry: () { setState(() => _loading = true); _load(); },
      empty: (!_loading && _follows.isEmpty)
          ? const EmptyView(
              icon: Icons.add_location_alt_outlined,
              title: 'No places followed yet',
              body: 'Follow a place from a report, the map, or trends to get updates about it.',
            )
          : null,
      child: ListView(
        padding: const EdgeInsets.symmetric(vertical: AppSpacing.s3),
        children: [
          for (final f in _follows) ...[
            Builder(builder: (_) {
              final t = _targetOf(f as Map);
              final name = t?['name'] as String? ?? 'Place';
              return ListTile(
                leading: const Icon(Icons.place_outlined),
                title: Text(name),
                subtitle: Text(
                    '${(f['targetType'] as String? ?? '').toLowerCase().replaceAll('_', ' ')} · alerts ${_freq[f['frequency']] ?? f['frequency']}'),
                trailing: PopupMenuButton<String>(
                  tooltip: 'Alert options',
                  onSelected: (v) {
                    if (v == 'unfollow') {
                      _unfollow(f);
                    } else {
                      _setFreq(f, v);
                    }
                  },
                  itemBuilder: (_) => [
                    for (final e in _freq.entries)
                      PopupMenuItem(
                        value: e.key,
                        child: Text(
                            '${f['frequency'] == e.key ? '✓ ' : ''}Alerts: ${e.value}'),
                      ),
                    const PopupMenuDivider(),
                    const PopupMenuItem(
                        value: 'unfollow', child: Text('Unfollow')),
                  ],
                ),
              );
            }),
          ],
        ],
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
  final Map<String, String> _scope = {};

  String get _scopeParams {
    final p = <String, String>{'windowHours': '$_windowHours', ..._scope};
    return p.entries.map((e) => '${e.key}=${e.value}').join('&');
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final results = await Future.wait([
      AuthState.instance.call('GET', '/v1/trends?$_scopeParams'),
      AuthState.instance.call('GET', '/v1/pulse?${_scope.entries.map((e) => '${e.key}=${e.value}').join('&')}'),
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

  void _drill(Map<dynamic, dynamic> child) {
    final type = child['type'] as String?;
    setState(() {
      if (type == 'country') {
        _scope
          ..clear()
          ..['countryId'] = child['id'] as String;
      } else if (type == 'adminArea') {
        _scope
          ..remove('localityId')
          ..['adminAreaId'] = child['id'] as String;
      } else {
        _scope['localityId'] = child['id'] as String;
      }
    });
    _load();
  }

  void _drillUp(String level) {
    setState(() {
      if (level == 'global') {
        _scope.clear();
      } else if (level == 'country') {
        _scope
          ..remove('adminAreaId')
          ..remove('localityId');
      } else {
        _scope.remove('localityId');
      }
    });
    _load();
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
                  '${_pulse?['developingSituations'] ?? 0} developing',
                  style: AppTypography.caption,
                ),
              ),
            // Geo breadcrumb — tap any parent to zoom back out.
            Builder(builder: (_) {
              final scope = _pulse?['scope'] as Map<String, dynamic>?;
              if (scope == null || scope['level'] == 'global') {
                return const SizedBox.shrink();
              }
              final path = (scope['path'] as List? ?? const [])
                  .map((e) => e as String)
                  .toList();
              return Padding(
                padding: const EdgeInsets.only(bottom: AppSpacing.s3),
                child: Wrap(
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    InkWell(
                      onTap: () => _drillUp('global'),
                      child: Text('🌍 Global',
                          style: AppTypography.caption.copyWith(
                              color: Theme.of(context).colorScheme.primary)),
                    ),
                    for (var i = 0; i < path.length - 1; i++) ...[
                      Text(' › ', style: AppTypography.caption),
                      InkWell(
                        onTap: () => _drillUp(i == 0 ? 'country' : 'adminArea'),
                        child: Text(path[i],
                            style: AppTypography.caption.copyWith(
                                color:
                                    Theme.of(context).colorScheme.primary)),
                      ),
                    ],
                    Text(' › ', style: AppTypography.caption),
                    Text(scope['name'] as String? ?? '',
                        style: AppTypography.caption
                            .copyWith(fontWeight: FontWeight.w600)),
                  ],
                ),
              );
            }),
            // Drill-down into child areas.
            Builder(builder: (_) {
              final children = ((_pulse?['children'] as List?) ?? const [])
                  .where((c) => ((c as Map)['reports'] as num? ?? 0) > 0)
                  .take(12)
                  .toList();
              if (children.isEmpty) return const SizedBox.shrink();
              return Padding(
                padding: const EdgeInsets.only(bottom: AppSpacing.s4),
                child: Wrap(
                  spacing: AppSpacing.s3,
                  runSpacing: AppSpacing.s3,
                  children: [
                    for (final c in children)
                      FilterChipOi(
                        label:
                            '${(c as Map)['name']} · ${c['reports']}',
                        active: false,
                        onTap: () => _drill(c),
                      ),
                  ],
                ),
              );
            }),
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
                    onTap: () => context.push(AppRoutes.topic(
                      (t['topic'] as String?) ?? 'Topic',
                      categoryId: t['categoryId'] as String?,
                      adminAreaId: t['areaId'] as String?,
                      countryId: t['countryId'] as String?,
                    )),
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

/// Intel Live discovery — real /v1/live feed of broadcasts + replays.
class LiveDiscoveryScreen extends StatefulWidget {
  const LiveDiscoveryScreen({super.key});

  @override
  State<LiveDiscoveryScreen> createState() => _LiveDiscoveryScreenState();
}

class _LiveDiscoveryScreenState extends State<LiveDiscoveryScreen> {
  List<dynamic> _items = const [];
  bool _loading = true;
  String? _error;
  String _tab = 'live';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final path = '/v1/live?limit=30&status=$_tab';
    final res = await AuthState.instance.call('GET', path);
    if (!mounted) return;
    setState(() {
      _loading = false;
      _error = res.ok ? null : res.error;
      if (res.ok) _items = res.data?['items'] as List? ?? const [];
    });
  }

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Intel Live',
      phase: _loading
          ? ScreenPhase.loading
          : _error != null
              ? ScreenPhase.error
              : ScreenPhase.ready,
      errorMessage: _error,
      onRetry: () { setState(() => _loading = true); _load(); },
      empty: _items.isEmpty
          ? const EmptyView(
              icon: Icons.live_tv_outlined,
              title: 'Nothing live right now',
              body: 'Live coverage of developing events appears here.')
          : null,
      child: Column(children: [
        Padding(
          padding: const EdgeInsets.all(AppSpacing.s4),
          child: Row(children: [
            FilterChipOi(
              label: 'Live now', active: _tab == 'live',
              onTap: () { setState(() { _tab = 'live'; _loading = true; }); _load(); }),
            const SizedBox(width: AppSpacing.s3),
            FilterChipOi(
              label: 'Replays', active: _tab == 'replays',
              onTap: () { setState(() { _tab = 'replays'; _loading = true; }); _load(); }),
          ]),
        ),
        Expanded(
          child: RefreshIndicator(
            onRefresh: _load,
            child: ListView.builder(
              itemCount: _items.length,
              itemBuilder: (_, i) => _BroadcastCard(b: _items[i] as Map<String, dynamic>),
            ),
          ),
        ),
      ]),
    );
  }
}

class _BroadcastCard extends StatelessWidget {
  const _BroadcastCard({required this.b});
  final Map<String, dynamic> b;

  @override
  Widget build(BuildContext context) {
    final country = b['country'] as Map<String, dynamic>?;
    final locality = b['locality'] as Map<String, dynamic>?;
    final host = b['host'] as Map<String, dynamic>?;
    final isLive = b['status'] == 'LIVE';
    final place = [locality?['name'], country?['name']]
        .whereType<String>().join(', ');
    return Card(
      margin: const EdgeInsets.symmetric(
          horizontal: AppSpacing.s4, vertical: AppSpacing.s2),
      child: ListTile(
        onTap: () => context.push('/live/${b['id']}'),
        leading: Icon(
          isLive ? Icons.sensors : Icons.replay,
          color: isLive ? AppColorsDark.danger : AppColorsDark.textTertiary),
        title: Text(b['title'] as String? ?? 'Broadcast',
            maxLines: 2, overflow: TextOverflow.ellipsis),
        subtitle: Text(
          '${host?['handle'] != null ? '@${host!['handle']}' : 'Anonymous'}'
          '${place.isNotEmpty ? ' · $place' : ''}'
          ' · ${b['viewerCount'] ?? 0} watching',
          style: AppTypography.caption),
        trailing: isLive
            ? const Text('LIVE',
                style: TextStyle(color: AppColorsDark.danger,
                    fontWeight: FontWeight.w700, fontSize: 12))
            : null,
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
class CollectionsScreen extends StatefulWidget {
  const CollectionsScreen({super.key});

  @override
  State<CollectionsScreen> createState() => _CollectionsScreenState();
}

class _CollectionsScreenState extends State<CollectionsScreen> {
  List<_CollectionRow>? _rows;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final r = await AuthState.instance.call('GET', '/v1/collections?limit=50');
    if (!mounted) return;
    if (!r.ok) {
      setState(() => _error = 'Could not load collections.');
      return;
    }
    final items = (r.data as Map?)?['items'] as List? ?? const [];
    setState(() => _rows = [
      for (final j in items)
        _CollectionRow(
          name: j['name'] as String? ?? 'Untitled',
          count: ((j['_count'] as Map?)?['items'] as num?)?.toInt() ?? 0,
          kind: j['kind'] as String? ?? 'CUSTOM',
        ),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Collections',
      child: _error != null
          ? EmptyView(icon: Icons.error_outline, title: _error!,
              body: 'Check your connection and try again.')
          : _rows == null
              ? const Center(child: Padding(
                  padding: EdgeInsets.all(AppSpacing.s9),
                  child: CircularProgressIndicator()))
              : _rows!.isEmpty
                  ? const EmptyView(
                      icon: Icons.bookmark_outline,
                      title: 'No collections yet',
                      body: 'Save reports from the feed to start a collection.')
                  : ListView(
                      padding: const EdgeInsets.all(AppSpacing.s5),
                      children: [
                        for (final c in _rows!)
                          _CollectionTile(name: c.name, count: c.count,
                              icon: c.kind == 'WATCH'
                                  ? Icons.folder_outlined
                                  : Icons.bookmark_outline),
                      ],
                    ),
    );
  }
}

class _CollectionRow {
  const _CollectionRow({required this.name, required this.count, required this.kind});
  final String name;
  final int count;
  final String kind;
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

/// Intel Live broadcast room — metadata + replay (video_player) + live chat.
/// Realtime media transport needs livekit_client (evaluated: docs/
/// LIVE-PROVIDER-EVALUATION.md); until that SDK ships in-app the room
/// shows status, chat and any replay.
class LiveRoomScreen extends StatefulWidget {
  const LiveRoomScreen({super.key, required this.broadcastId});
  final String broadcastId;

  @override
  State<LiveRoomScreen> createState() => _LiveRoomScreenState();
}

class _LiveRoomScreenState extends State<LiveRoomScreen> {
  Map<String, dynamic>? _b;
  List<dynamic> _chat = const [];
  bool _loading = true;
  String? _error;
  final _draft = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final res = await AuthState.instance
        .call('GET', '/v1/live/${widget.broadcastId}');
    final chat = await AuthState.instance
        .call('GET', '/v1/live/${widget.broadcastId}/messages?limit=50');
    if (!mounted) return;
    setState(() {
      _loading = false;
      _error = res.ok ? null : res.error;
      if (res.ok) _b = res.data as Map<String, dynamic>;
      if (chat.ok) {
        _chat = (chat.data as List? ?? const []).reversed.toList();
      }
    });
  }

  Future<void> _send() async {
    final body = _draft.text.trim();
    if (body.isEmpty) return;
    _draft.clear();
    final res = await AuthState.instance.call(
        'POST', '/v1/live/${widget.broadcastId}/messages',
        body: {'body': body});
    if (res.ok) {
      final chat = await AuthState.instance
          .call('GET', '/v1/live/${widget.broadcastId}/messages?limit=50');
      if (mounted && chat.ok) {
        setState(() => _chat = (chat.data as List? ?? const []).reversed.toList());
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final b = _b;
    final isLive = b?['status'] == 'LIVE';
    final replay = b?['replayUrl'] as String?;
    return ScreenScaffold(
      title: isLive ? '● LIVE' : 'Broadcast',
      phase: _loading
          ? ScreenPhase.loading
          : _error != null
              ? ScreenPhase.error
              : ScreenPhase.ready,
      errorMessage: _error,
      onRetry: () { setState(() => _loading = true); _load(); },
      child: b == null
          ? const SizedBox.shrink()
          : Column(children: [
              // Stage — replay video or status card
              AspectRatio(
                aspectRatio: 16 / 9,
                child: Container(
                  color: Colors.black,
                  child: replay != null && !isLive
                      ? _ReplayPlayer(url: replay)
                      : Center(
                          child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(
                                    isLive
                                        ? Icons.sensors
                                        : Icons.live_tv_outlined,
                                    color: Colors.white54, size: 44),
                                const SizedBox(height: 8),
                                Text(
                                  isLive
                                      ? 'Live now — ${b['viewerCount'] ?? 0} watching'
                                      : b['status'] == 'TERMINATED'
                                          ? 'Terminated by moderators'
                                          : 'Broadcast ended',
                                  style: const TextStyle(color: Colors.white70)),
                              ]),
                        ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.all(AppSpacing.s4),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(b['title'] as String? ?? '',
                          style: AppTypography.titleCard),
                      const SizedBox(height: 4),
                      Text(
                        '${(b['host'] as Map?)?['handle'] != null ? '@${(b['host'] as Map)['handle']}' : 'Anonymous'}'
                        ' · ${[(b['locality'] as Map?)?['name'], (b['country'] as Map?)?['name']].whereType<String>().join(', ')}',
                        style: AppTypography.caption),
                    ]),
              ),
              const Divider(height: 1),
              Expanded(
                child: _chat.isEmpty
                    ? const Center(
                        child: Text('No messages yet',
                            style: TextStyle(color: Colors.white38)))
                    : ListView.builder(
                        itemCount: _chat.length,
                        itemBuilder: (_, i) {
                          final m = _chat[i] as Map<String, dynamic>;
                          return ListTile(
                            dense: true,
                            leading: m['kind'] == 'QUESTION'
                                ? const Icon(Icons.help_outline, size: 18)
                                : null,
                            title: Text(
                                '@${(m['author'] as Map?)?['handle'] ?? 'anon'}',
                                style: const TextStyle(
                                    fontSize: 12, color: Colors.white54)),
                            subtitle: Text('${m['body']}',
                                style:
                                    const TextStyle(color: Colors.white)),
                          );
                        },
                      ),
              ),
              if (isLive)
                Padding(
                  padding: const EdgeInsets.all(8),
                  child: Row(children: [
                    Expanded(
                      child: TextField(
                        controller: _draft,
                        style: const TextStyle(color: Colors.white),
                        decoration:
                            const InputDecoration(hintText: 'Say something…'),
                        onSubmitted: (_) => _send(),
                      ),
                    ),
                    IconButton(
                        icon: const Icon(Icons.send), onPressed: _send),
                  ]),
                ),
            ]),
    );
  }
}

class _ReplayPlayer extends StatefulWidget {
  const _ReplayPlayer({required this.url});
  final String url;

  @override
  State<_ReplayPlayer> createState() => _ReplayPlayerState();
}

class _ReplayPlayerState extends State<_ReplayPlayer> {
  late final VideoPlayerController _c;
  bool _ready = false;

  @override
  void initState() {
    super.initState();
    _c = VideoPlayerController.networkUrl(Uri.parse(widget.url))
      ..initialize().then((_) {
        if (mounted) setState(() => _ready = true);
      });
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!_ready) return const Center(child: CircularProgressIndicator());
    return GestureDetector(
      onTap: () => setState(
          () => _c.value.isPlaying ? _c.pause() : _c.play()),
      child: Stack(alignment: Alignment.center, children: [
        AspectRatio(aspectRatio: _c.value.aspectRatio, child: VideoPlayer(_c)),
        if (!_c.value.isPlaying)
          const Icon(Icons.play_arrow, color: Colors.white70, size: 56),
      ]),
    );
  }
}

// ---------------------------------------------------------------------------
// Intel AI assistant (PROMPT 18) — conversational intelligence queries.
// Answers arrive with cited Intel refs; verified/unverified is always
// distinguished. Conversation persists server-side when authenticated.
// ---------------------------------------------------------------------------

class AiAssistantScreen extends StatefulWidget {
  const AiAssistantScreen({super.key});

  @override
  State<AiAssistantScreen> createState() => _AiAssistantScreenState();
}

class _AiAssistantScreenState extends State<AiAssistantScreen> {
  final _input = TextEditingController();
  final _scroll = ScrollController();
  final List<Map<String, dynamic>> _messages = [];
  String? _conversationId;
  bool _sending = false;

  static const _suggestions = [
    "What's happening near me?",
    'Summarize today\u2019s reports',
    'Which reports are disputed?',
    'Show me verified emergency reports',
  ];

  @override
  void dispose() {
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _send([String? preset]) async {
    final q = (preset ?? _input.text).trim();
    if (q.isEmpty || _sending) return;
    setState(() {
      _sending = true;
      _input.clear();
      _messages.add({'role': 'USER', 'content': q});
      _messages.add({'role': 'ASSISTANT', 'pending': true});
    });
    final res = await AuthState.instance.call('POST', '/v1/ai/assistant', body: {
      'question': q,
      if (_conversationId != null) 'conversationId': _conversationId,
    });
    if (!mounted) return;
    setState(() {
      _sending = false;
      _messages.removeLast();
      final d = res.data;
      if (res.ok && d is Map<String, dynamic>) {
        _conversationId = d['conversationId'] as String? ?? _conversationId;
        _messages.add({
          'role': 'ASSISTANT',
          'content': d['answer'] as String? ?? '',
          'citations': d['citations'],
          'confidence': d['confidence'],
          'limitations': d['limitations'],
        });
      } else {
        _messages.add({'role': 'ASSISTANT', 'content': res.error ?? 'Assistant unavailable'});
      }
    });
    await Future.delayed(const Duration(milliseconds: 50));
    if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
  }

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Intel AI',
      phase: ScreenPhase.ready,
      child: Column(children: [
        Expanded(
          child: _messages.isEmpty
              ? Padding(
                  padding: const EdgeInsets.all(AppSpacing.s6),
                  child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                    const Text('Ask about reports, places and incidents.\nEvery answer cites its Intel sources.',
                        textAlign: TextAlign.center),
                    const SizedBox(height: AppSpacing.s5),
                    Wrap(spacing: AppSpacing.s2, runSpacing: AppSpacing.s2, alignment: WrapAlignment.center, children: [
                      for (final s in _suggestions)
                        FilterChipOi(label: s, active: false, onTap: () => _send(s)),
                    ]),
                  ]),
                )
              : ListView.builder(
                  controller: _scroll,
                  padding: const EdgeInsets.all(AppSpacing.s4),
                  itemCount: _messages.length,
                  itemBuilder: (_, i) => _AiBubble(m: _messages[i]),
                ),
        ),
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(
                AppSpacing.s4, AppSpacing.s2, AppSpacing.s4, AppSpacing.s3),
            child: Row(children: [
              Expanded(
                child: TextField(
                  controller: _input,
                  maxLength: 2000,
                  decoration: const InputDecoration(
                    hintText: 'Ask Intel AI…',
                    counterText: '',
                    isDense: true,
                    border: OutlineInputBorder(),
                  ),
                  onSubmitted: (_) => _send(),
                ),
              ),
              const SizedBox(width: AppSpacing.s2),
              IconButton(
                icon: const Icon(Icons.send),
                onPressed: _sending ? null : () => _send(),
              ),
            ]),
          ),
        ),
      ]),
    );
  }
}

class _AiBubble extends StatelessWidget {
  const _AiBubble({required this.m});
  final Map<String, dynamic> m;

  static const _verifyColors = <String, Color>{
    'VERIFIED': Color(0xFF34D399),
    'CORROBORATED': Color(0xFF60A5FA),
    'UNVERIFIED': Color(0xFF9CA3AF),
    'DISPUTED': Color(0xFFFBBF24),
    'FALSE_OR_RETRACTED': Color(0xFFF87171),
  };

  @override
  Widget build(BuildContext context) {
    final isUser = m['role'] == 'USER';
    if (m['pending'] == true) {
      return const Align(
        alignment: Alignment.centerLeft,
        child: Padding(
          padding: EdgeInsets.symmetric(vertical: 8),
          child: Text('Retrieving reports…',
              style: TextStyle(color: Colors.grey, fontSize: 13)),
        ),
      );
    }
    final citations = (m['citations'] as List?)?.cast<Map>() ?? const [];
    final limitations = (m['limitations'] as List?)?.cast<dynamic>() ?? const [];
    return Align(
      alignment: isUser ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        margin: const EdgeInsets.symmetric(vertical: 4),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * .82),
        decoration: BoxDecoration(
          color: isUser ? const Color(0xFF2563EB) : const Color(0xFF111827),
          borderRadius: BorderRadius.circular(14),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(m['content'] as String? ?? '',
              style: const TextStyle(color: Colors.white, fontSize: 14, height: 1.45)),
          if (citations.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Wrap(spacing: 6, runSpacing: 6, children: [
                for (final c in citations)
                  GestureDetector(
                    onTap: () => context.push('/intel/${c['ref']}'),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: Colors.white.withValues(alpha: .10),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Row(mainAxisSize: MainAxisSize.min, children: [
                        Container(
                          width: 7, height: 7,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: _verifyColors[c['verificationStatus']] ?? Colors.grey,
                          ),
                        ),
                        const SizedBox(width: 4),
                        Text('${c['ref']}',
                            style: const TextStyle(color: Color(0xFF93C5FD), fontSize: 11)),
                      ]),
                    ),
                  ),
              ]),
            ),
          if (limitations.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text('⚠ ${limitations.join(' ')}',
                  style: const TextStyle(color: Color(0xFFFBBF24), fontSize: 11)),
            ),
        ]),
      ),
    );
  }
}

/// Topic reports — the stories behind a trend. A trend chip carries
/// categoryId + geo ids so this lists real reports, not a text search.
class TopicReportsScreen extends StatefulWidget {
  const TopicReportsScreen({
    super.key,
    required this.name,
    this.categoryId,
    this.adminAreaId,
    this.countryId,
  });

  final String name;
  final String? categoryId;
  final String? adminAreaId;
  final String? countryId;

  @override
  State<TopicReportsScreen> createState() => _TopicReportsScreenState();
}

class _TopicReportsScreenState extends State<TopicReportsScreen> {
  final List<Map<String, dynamic>> _items = [];
  String? _cursor;
  bool _loading = true;
  String? _error;

  String get _path {
    final p = <String, String>{'sort': 'new', 'limit': '20'};
    if (widget.categoryId != null) p['categoryId'] = widget.categoryId!;
    if (widget.adminAreaId != null) p['adminAreaId'] = widget.adminAreaId!;
    if (widget.countryId != null) p['countryId'] = widget.countryId!;
    if (_cursor != null) p['cursor'] = _cursor!;
    return '/v1/feed/global?${p.entries.map((e) => '${e.key}=${e.value}').join('&')}';
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool more = false}) async {
    final r = await AuthState.instance.call('GET', _path);
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (r.ok) {
        final data = r.data as Map<String, dynamic>;
        if (!more) _items.clear();
        final seen = _items.map((i) => i['id']).toSet();
        _items.addAll(((data['items'] as List?) ?? const [])
            .cast<Map<String, dynamic>>()
            .where((i) => seen.add(i['id'])));
        _cursor = data['meta']?['nextCursor'] as String?;
      } else {
        _error = Plain.friendlyError(r.error,
            fallback: "Couldn't load these reports.");
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: widget.name,
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          if (_items.isEmpty && _loading)
            const Padding(
              padding: EdgeInsets.all(AppSpacing.s6),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_items.isEmpty && _error != null)
            EmptyView(
              icon: Icons.cloud_off_outlined,
              title: 'No connection',
              body: _error!,
            )
          else if (_items.isEmpty)
            const EmptyView(
              icon: Icons.article_outlined,
              title: 'Nothing here yet',
              body: 'No public reports match this topic right now.',
            )
          else
            for (final c in _items)
              Builder(builder: (context) {
                final country = c['country'] as Map? ?? {};
                final area = c['adminArea'] as Map? ?? {};
                final locality = c['locality'] as Map? ?? {};
                final category = c['category'] as Map? ?? {};
                final author = c['author'] as Map?;
                final stats = c['stats'] as Map? ?? c['_count'] as Map? ?? {};
                return Padding(
                  padding: const EdgeInsets.only(bottom: AppSpacing.s4),
                  child: IntelCard(
                    locationHeader: LocationHeader(
                      countryCode: (country['iso2'] ?? 'UN') as String,
                      country: (country['name'] ?? 'Unknown') as String,
                      region: area['name'] as String?,
                      locality: locality['name'] as String?,
                      categoryLabel: category['label'] as String?,
                      categoryKey: category['key'] as String?,
                    ),
                    author: author == null
                        ? null
                        : ((author['profile'] as Map?)?['displayName']
                                as String?) ??
                            '@${author['handle']}',
                    relativeTime:
                        _relTime((c['publishedAt'] ?? c['createdAt']) as String?),
                    title: c['title'] as String?,
                    description: (c['description'] ?? '') as String,
                    verificationStatus:
                        (c['verificationStatus'] as String?)?.toLowerCase(),
                    incidentStatus:
                        (c['incidentStatus'] as String?)?.toLowerCase(),
                    stats:
                        '✓ ${stats['confirmations'] ?? 0} confirmations · 💬 ${stats['comments'] ?? 0}',
                    onTap: () =>
                        context.push(AppRoutes.intel(c['id'] as String)),
                  ),
                );
              }),
          if (_cursor != null && !_loading)
            Center(
              child: TextButton(
                onPressed: () {
                  setState(() => _loading = true);
                  _load(more: true);
                },
                child: const Text('Load more'),
              ),
            ),
        ],
      ),
    );
  }
}
