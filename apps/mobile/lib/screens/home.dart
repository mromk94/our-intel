import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/api.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/tokens.dart';

/// Home feed — For You (ranked) / Following / Local / Global with
/// pull-to-refresh, cursor pagination and optimistic interactions.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with SingleTickerProviderStateMixin {
  static const _segments = ['for-you', 'following', 'local', 'global'];
  static const _labels = ['For You', 'Following', 'Local', 'Global'];

  late final TabController _tabs = TabController(length: _segments.length, vsync: this);
  bool _latest = false;

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'OUR INTEL',
      actions: [
        IconButton(
          icon: const Icon(Icons.search),
          tooltip: 'Search',
          onPressed: () => context.push(AppRoutes.search),
        ),
        IconButton(
          icon: const Icon(Icons.notifications_outlined),
          tooltip: 'Notifications',
          onPressed: () => context.push(AppRoutes.notifications),
        ),
      ],
      child: Column(
        children: [
          Row(
            children: [
              Expanded(
                child: TabBar(
                  controller: _tabs,
                  isScrollable: true,
                  tabAlignment: TabAlignment.start,
                  dividerColor: Theme.of(context).colorScheme.outline.withValues(alpha: 0.4),
                  tabs: [for (final l in _labels) Tab(text: l)],
                ),
              ),
              TextButton(
                onPressed: () => setState(() => _latest = !_latest),
                child: Text(_latest ? 'Latest' : 'Ranked',
                    style: const TextStyle(fontSize: 12)),
              ),
            ],
          ),
          Expanded(
            child: TabBarView(
              controller: _tabs,
              children: [
                for (var i = 0; i < _segments.length; i++)
                  _FeedView(key: ValueKey('${_segments[i]}-$_latest'), segment: _segments[i], latest: _latest),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// One feed segment — real API data, pull-to-refresh, scroll-edge load-more.
class _FeedView extends StatefulWidget {
  const _FeedView({super.key, required this.segment, required this.latest});

  final String segment;
  final bool latest;

  @override
  State<_FeedView> createState() => _FeedViewState();
}

class _FeedViewState extends State<_FeedView> with AutomaticKeepAliveClientMixin {
  final _scroll = ScrollController();
  final List<Map<String, dynamic>> _items = [];
  String? _cursor;
  bool _loading = false;
  bool _refreshing = true;
  String? _error;

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.pixels > _scroll.position.maxScrollExtent - 400) {
        _load(more: true);
      }
    });
    _load();
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load({bool more = false}) async {
    if (_loading || (more && _cursor == null)) return;
    _loading = true;
    if (!more) setState(() => _refreshing = true);
    var path = '/v1/feed/${widget.segment}?';
    if (more && _cursor != null) path += 'cursor=$_cursor&';
    if (widget.latest) path += 'sort=new';
    final res = await AuthState.instance.call('GET', path);
    if (!mounted) return;
    setState(() => _refreshing = false);
    _loading = false;
    if (!res.ok) {
      _error = res.error;
      return;
    }
    _error = null;
    final data = res.data as Map<String, dynamic>;
    final next = (data['items'] as List).cast<Map<String, dynamic>>();
    _cursor = data['meta']?['nextCursor'] as String?;
    if (!more) _items.clear();
    // Dedup — reposted reports can re-surface.
    final seen = _items.map((i) => i['id']).toSet();
    _items.addAll(next.where((i) => seen.add(i['id'])));
    setState(() {});
  }

  Future<void> _act(Map<String, dynamic> card, String action) async {
    final id = card['id'] as String;
    final viewer = Map<String, dynamic>.from(
        (card['viewer'] as Map?)?.cast<String, dynamic>() ??
            {'reactions': <dynamic>[], 'reposted': false, 'bookmarked': false});
    final snapshot = Map<String, dynamic>.from(card);

    void apply(void Function() fn) => setState(() {
          fn();
          card['viewer'] = viewer;
        });

    if (action == 'react') {
      final reactions = List<dynamic>.from(viewer['reactions'] as List? ?? []);
      final active = reactions.contains('UPVOTE');
      apply(() {
        viewer['reactions'] = active ? <dynamic>[] : ['UPVOTE'];
        final s = card['stats'] as Map? ?? {};
        s['reactions'] = ((s['reactions'] as num?) ?? 0).toInt() + (active ? -1 : 1);
      });
      final r = await AuthState.instance.call(
          active ? 'DELETE' : 'PUT', '/v1/intel/$id/reactions/UPVOTE');
      if (!r.ok) setState(() => card.addAll(snapshot));
    } else if (action == 'bookmark' || action == 'repost') {
      final key = '${action}ed';
      final was = viewer[key] == true;
      apply(() {
        viewer[key] = !was;
        if (action == 'repost') {
          final s = card['stats'] as Map? ?? {};
          s['reposts'] = ((s['reposts'] as num?) ?? 0).toInt() + (was ? -1 : 1);
        }
      });
      final r = await AuthState.instance.call(
          was ? 'DELETE' : 'POST', '/v1/intel/$id/$action');
      if (!r.ok) setState(() => card.addAll(snapshot));
    } else if (action == 'confirm' && viewer['confirmed'] != true) {
      apply(() {
        viewer['confirmed'] = true;
        final s = card['stats'] as Map? ?? {};
        s['confirmations'] = ((s['confirmations'] as num?) ?? 0).toInt() + 1;
      });
      final r = await AuthState.instance
          .call('POST', '/v1/verification/reports/$id/confirm');
      if (!r.ok) setState(() => card.addAll(snapshot));
    }
  }

  String _rel(String? iso) {
    if (iso == null) return '';
    final s = DateTime.now().difference(DateTime.parse(iso)).inSeconds;
    if (s < 60) return '${s}s ago';
    if (s < 3600) return '${s ~/ 60}m ago';
    if (s < 86400) return '${s ~/ 3600}h ago';
    return '${s ~/ 86400}d ago';
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final signedIn = AuthState.instance.signedIn;

    if (_error != null && _items.isEmpty) {
      return EmptyView(
        icon: Icons.cloud_off,
        title: 'Feed unavailable',
        body: _error!,
        actionLabel: 'Retry',
        onAction: _load,
      );
    }
    if (!_refreshing && _items.isEmpty) {
      final following = widget.segment == 'following';
      return RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          children: [
            SizedBox(height: MediaQuery.of(context).size.height * 0.55, child: EmptyView(
              icon: following ? Icons.people_outline : Icons.public,
              title: following ? 'No reports from people you follow' : 'No reports yet',
              body: following
                  ? 'Follow correspondents and locations to build your feed.'
                  : 'Fresh intelligence will appear here.',
            )),
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        controller: _scroll,
        padding: const EdgeInsets.all(AppSpacing.s5),
        itemCount: _items.length + (_cursor != null ? 1 : 0),
        separatorBuilder: (_, __) => const SizedBox(height: AppSpacing.s4),
        itemBuilder: (context, i) {
          if (i >= _items.length) {
            return const Padding(
              padding: EdgeInsets.all(AppSpacing.s4),
              child: Center(child: CircularProgressIndicator()),
            );
          }
          final c = _items[i];
          final country = c['country'] as Map? ?? {};
          final area = c['adminArea'] as Map? ?? {};
          final locality = c['locality'] as Map? ?? {};
          final category = c['category'] as Map? ?? {};
          final author = c['author'] as Map?;
          final stats = c['stats'] as Map? ?? {};
          final media = c['media'] as List? ?? [];
          final viewer = (c['viewer'] as Map?) ?? {};
          final confirmed = viewer['confirmed'] == true;

          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              IntelCard(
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
                    : ((author['profile'] as Map?)?['displayName'] as String?) ??
                        '@${author['handle']}',
                relativeTime: _rel((c['publishedAt'] ?? c['createdAt']) as String?),
                title: c['title'] as String?,
                description: (c['description'] ?? '') as String,
                verificationStatus:
                    (c['verificationStatus'] as String?)?.toLowerCase(),
                incidentStatus: (c['incidentStatus'] as String?)?.toLowerCase(),
                stats:
                    '✓ ${stats['confirmations'] ?? 0} confirmations · 💬 ${stats['comments'] ?? 0} · ▲ ${stats['reactions'] ?? 0}',
                onTap: () => context.push(AppRoutes.intel(c['id'] as String)),
              ),
              if (media.isNotEmpty && (media.first as Map)['kind'] == 'IMAGE')
                ClipRRect(
                  borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
                  child: Image.network(
                    (media.first['thumbnailUrl'] ?? media.first['url']) as String,
                    height: 180, fit: BoxFit.cover,
                    errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                  ),
                ),
              Row(
                children: [
                  _Action(
                    icon: (viewer['reactions'] as List? ?? []).contains('UPVOTE')
                        ? Icons.thumb_up : Icons.thumb_up_outlined,
                    label: 'React',
                    onTap: signedIn ? () => _act(c, 'react') : null,
                  ),
                  _Action(
                    icon: confirmed ? Icons.verified : Icons.fact_check_outlined,
                    label: confirmed ? 'Confirmed' : 'Confirm',
                    onTap: signedIn ? () => _act(c, 'confirm') : null,
                  ),
                  _Action(
                    icon: Icons.mode_comment_outlined,
                    label: '${stats['comments'] ?? 0}',
                    onTap: () => context.push(AppRoutes.intel(c['id'] as String)),
                  ),
                  _Action(
                    icon: viewer['reposted'] == true ? Icons.repeat_on : Icons.repeat,
                    label: 'Repost',
                    onTap: signedIn ? () => _act(c, 'repost') : null,
                  ),
                  _Action(
                    icon: viewer['bookmarked'] == true
                        ? Icons.bookmark : Icons.bookmark_border,
                    label: 'Save',
                    onTap: signedIn ? () => _act(c, 'bookmark') : null,
                  ),
                ],
              ),
            ],
          );
        },
      ),
    );
  }
}

class _Action extends StatelessWidget {
  const _Action({required this.icon, required this.label, this.onTap});

  final IconData icon;
  final String label;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: AppSpacing.s2),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, size: 15,
                  color: onTap == null
                      ? Theme.of(context).disabledColor
                      : Theme.of(context).colorScheme.secondary),
              const SizedBox(width: 4),
              Text(label, style: const TextStyle(fontSize: 11)),
            ],
          ),
        ),
      ),
    );
  }
}
