import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/api.dart';
import '../app/metrics.dart';
import '../app/net.dart';
import '../app/offline.dart';
import '../app/perf.dart';
import '../app/prefs.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/motion.dart';
import '../design_system/plain.dart';
import '../design_system/tokens.dart';
import 'onboarding.dart';

/// Home feed — For You (ranked) / Following / Local / Global with
/// pull-to-refresh, cursor pagination and optimistic interactions.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with SingleTickerProviderStateMixin {
  static const _segments = ['for-you', 'following', 'global'];
  static const _labels = ['For You', 'Following', 'Global'];

  late final TabController _tabs = TabController(
      length: _segments.length,
      // Personalization (P13) — preferred default feed segment.
      initialIndex: _segments
          .indexOf(UserPrefs.instance.defaultSegment)
          .clamp(0, _segments.length - 1),
      vsync: this);
  bool _latest = UserPrefs.instance.defaultSort == 'new';
  List<Map<String, dynamic>> _areas = const [];
  List<Map<String, dynamic>> _topics = const [];

  @override
  void initState() {
    super.initState();
    UserPrefs.instance.markExplored('feed');
    // First-run onboarding — pushed once, skippable, restartable.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) OnboardingScreen.showIfNeeded(context);
    });
    // Discovery strip — public pulse regions + trending topics.
    // Skipped on constrained connections — nonessential requests.
    if (NetMonitor.instance.constrained) return;
    AuthState.instance.call('GET', '/v1/pulse', auth: false).then((r) {
      if (!mounted || !r.ok) return;
      setState(() => _areas =
          ((r.data as Map?)?['children'] as List? ?? []).take(6).cast<Map<String, dynamic>>().toList());
    });
    AuthState.instance.call('GET', '/v1/trends?windowHours=24', auth: false).then((r) {
      if (!mounted || !r.ok) return;
      setState(() => _topics =
          ((r.data as Map?)?['items'] as List? ?? []).take(8).cast<Map<String, dynamic>>().toList());
    });
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final me = AuthState.instance.me;
    final profile = (me?['profile'] as Map?)?.cast<String, dynamic>();
    final avatarUrl = profile?['avatarUrl'] as String?;
    final initials = ((profile?['displayName'] ?? me?['handle'] ?? '?') as String)
        .trim().split(RegExp(r'\s+')).take(2).map((w) => w[0].toUpperCase()).join();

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
        Padding(
          padding: const EdgeInsets.only(right: AppSpacing.s3),
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: () => context.push(AppRoutes.profile),
            child: CircleAvatar(
              radius: 16,
              backgroundImage: avatarUrl != null ? NetworkImage(avatarUrl) : null,
              child: avatarUrl == null
                  ? Text(initials, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700))
                  : null,
            ),
          ),
        ),
      ],
      child: Column(
        children: [
          // Segmented selector — sliding accent pill indicator.
          Row(
            children: [
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: AppSpacing.s5),
                  child: Container(
                    height: 40,
                    decoration: BoxDecoration(
                      color: Theme.of(context).colorScheme.surfaceContainerHighest,
                      borderRadius: BorderRadius.circular(AppRadius.pill.toDouble()),
                      border: Border.all(
                          color: const Color(0xFF94BEE9).withValues(alpha: 0.14)),
                    ),
                    child: TabBar(
                      controller: _tabs,
                      dividerColor: Colors.transparent,
                      indicatorSize: TabBarIndicatorSize.tab,
                      indicator: BoxDecoration(
                        color: Theme.of(context).colorScheme.primary.withValues(alpha: 0.14),
                        borderRadius: BorderRadius.circular(AppRadius.pill.toDouble()),
                        border: Border.all(
                            color: Theme.of(context).colorScheme.primary.withValues(alpha: 0.4)),
                      ),
                      labelColor: Theme.of(context).colorScheme.primary,
                      unselectedLabelColor: Theme.of(context).colorScheme.onSurfaceVariant,
                      labelStyle: AppTypography.meta.copyWith(fontWeight: FontWeight.w600),
                      unselectedLabelStyle: AppTypography.meta,
                      overlayColor: WidgetStateProperty.all(Colors.transparent),
                      tabs: [for (final l in _labels) Tab(text: l, height: 34)],
                    ),
                  ),
                ),
              ),
              TextButton(
                onPressed: () {
                  OiHaptics.select();
                  setState(() => _latest = !_latest);
                },
                child: Text(_latest ? 'Latest' : 'Ranked',
                    style: const TextStyle(fontSize: 12)),
              ),
            ],
          ),
          // Guidance pref (P13) — experienced users suppress tips.
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppSpacing.s5),
            child: ListenableBuilder(
              listenable: UserPrefs.instance,
              builder: (context, _) => UserPrefs.instance.guidance
                  ? const OiHint(
                      id: 'feed-segments',
                      text: 'Pick a feed — For you, Following, or Global. Choose a place on the map to see reports from a specific area.',
                    )
                  : const SizedBox.shrink(),
            ),
          ),
          if (_areas.isNotEmpty || _topics.isNotEmpty)
            _DiscoveryStrip(areas: _areas, topics: _topics),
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

/// Horizontal discovery strip — trending regions + topics, real pulse data.
class _DiscoveryStrip extends StatelessWidget {
  const _DiscoveryStrip({required this.areas, required this.topics});

  final List<Map<String, dynamic>> areas;
  final List<Map<String, dynamic>> topics;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return SizedBox(
      height: 74,
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.fromLTRB(
            AppSpacing.s5, AppSpacing.s3, AppSpacing.s5, AppSpacing.s4),
        children: [
          for (final a in areas)
            _StripCard(
              kicker: 'TRENDING AREA',
              kickerColor: scheme.onSurfaceVariant,
              title: '${flagEmoji((a['iso2'] ?? '') as String)} ${a['name']}',
              meta: '${a['reports']} reports · 24h',
              onTap: () => context.push(AppRoutes.topic(
                    (a['name'] ?? 'Area') as String,
                    adminAreaId: a['type'] == 'adminArea' ? a['id'] as String? : null,
                    countryId: a['type'] == 'country' ? a['id'] as String? : null,
                  )),
            ),
          for (final t in topics)
            _StripCard(
              kicker: 'TOPIC',
              kickerColor: const Color(0xFF54D6C8),
              title: (t['topic'] ?? '') as String,
              meta: '${t['reports']} reports'
                  '${(t['confirmations'] as num? ?? 0) > 0 ? ' · ✓${t['confirmations']}' : ''}',
              onTap: () => context.push(AppRoutes.topic(
                    (t['topic'] ?? 'Topic') as String,
                    categoryId: t['categoryId'] as String?,
                    adminAreaId: t['areaId'] as String?,
                    countryId: t['countryId'] as String?,
                  )),
            ),
        ],
      ),
    );
  }
}

class _StripCard extends StatelessWidget {
  const _StripCard({
    required this.kicker,
    required this.kickerColor,
    required this.title,
    required this.meta,
    required this.onTap,
  });

  final String kicker;
  final Color kickerColor;
  final String title;
  final String meta;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return OiPressable(
      onTap: onTap,
      child: Container(
        width: 150,
        margin: const EdgeInsets.only(right: AppSpacing.s3),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: scheme.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(AppRadius.lg.toDouble()),
          border: Border.all(color: const Color(0xFF94BEE9).withValues(alpha: 0.14)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text(kicker,
                style: AppTypography.overline.copyWith(color: kickerColor, fontSize: 9.5)),
            const SizedBox(height: 2),
            Text(title,
                maxLines: 1, overflow: TextOverflow.ellipsis,
                style: AppTypography.meta.copyWith(
                    color: scheme.onSurface, fontWeight: FontWeight.w600)),
            Text(meta, style: AppTypography.overline.copyWith(color: scheme.onSurfaceVariant)),
          ],
        ),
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
  int? _staleAt;
  bool _firstItemsMarked = false;
  int _lastLoopAt = 0;

  String get _cacheKey => 'feed-${widget.segment}-${widget.latest}';

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.pixels > _scroll.position.maxScrollExtent - 400) {
        if (_cursor != null) {
          _load(more: true);
        } else if (_items.isNotEmpty &&
            _scroll.position.maxScrollExtent > 0 &&
            DateTime.now().millisecondsSinceEpoch - _lastLoopAt > 15000) {
          // End of feed — loop: refresh page one (picks up new reports) and
          // return to the top. Cooldown prevents refetch cycles on static data.
          _lastLoopAt = DateTime.now().millisecondsSinceEpoch;
          _load().then((_) {
            if (mounted && _scroll.hasClients) {
              _scroll.animateTo(0,
                  duration: const Duration(milliseconds: 400),
                  curve: Curves.easeOut);
            }
          });
        }
      }
    });
    _restoreThenLoad();
  }

  /// Progressive startup — paint the last-saved feed instantly (marked stale),
  /// then refresh from the network in the background.
  Future<void> _restoreThenLoad() async {
    final cached = await cacheGet(_cacheKey);
    final cachedItems = (cached?.data as Map?)?['items'] as List?;
    if (cached != null && cachedItems != null && cachedItems.isNotEmpty && mounted) {
      _items
        ..clear()
        ..addAll(cachedItems.cast<Map<String, dynamic>>());
      _staleAt = cached.savedAt;
      setState(() {});
      if (!_firstItemsMarked) {
        _firstItemsMarked = true;
        Metrics.instance.mark('first-feed-items');
      }
    }
    await _load();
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
      // Offline path — fall back to the persistent cache and label it.
      final cached = await cacheGet(_cacheKey);
      final cachedItems = (cached?.data as Map?)?['items'] as List?;
      if (cached != null && cachedItems != null && cachedItems.isNotEmpty) {
        _items
          ..clear()
          ..addAll(cachedItems.cast<Map<String, dynamic>>());
        _cursor = null;
        _staleAt = cached.savedAt;
        _error = null;
        setState(() {});
      } else {
        _error = Plain.friendlyError(res.error,
            fallback: "Couldn't refresh the feed. Your saved content is still here.");
      }
      return;
    }
    _error = null;
    _staleAt = null;
    final data = res.data as Map<String, dynamic>;
    final next = (data['items'] as List).cast<Map<String, dynamic>>();
    _cursor = data['meta']?['nextCursor'] as String?;
    if (!more) {
      _items.clear();
      cacheSet(_cacheKey, {'items': next}); // offline-readable copy
    }
    // Dedup — reposted reports can re-surface.
    final seen = _items.map((i) => i['id']).toSet();
    _items.addAll(next.where((i) => seen.add(i['id'])));
    setState(() {});
    if (!_firstItemsMarked && _items.isNotEmpty) {
      _firstItemsMarked = true;
      Metrics.instance.mark('first-feed-items');
    }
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
    if (_refreshing && _items.isEmpty) {
      // First cold load — shape-matched skeletons, never a bare spinner.
      return ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          const _FeedCardSkeleton(),
          const SizedBox(height: AppSpacing.s4),
          const _FeedCardSkeleton(),
          const SizedBox(height: AppSpacing.s4),
          const _FeedCardSkeleton(),
          const SizedBox(height: AppSpacing.s4),
          const LoadingNote('Pulling in the latest reports…'),
        ],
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

    final poor = NetMonitor.instance.quality == NetQuality.poor ||
        NetMonitor.instance.quality == NetQuality.offline;
    // Tail row renders while a cursor remains; the "caught up" note shows
    // when the feed is exhausted (scroll past it to loop back to the top).
    final extraRows = (_staleAt != null ? 1 : 0) + 1;

    // Density pref (P13) — compact tightens list padding + separators.
    final compact = UserPrefs.instance.density == 'compact';
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        controller: _scroll,
        // Lite devices keep a tight cache window — bounded offscreen work.
        cacheExtent: PerfMonitor.instance.isLite ? 400 : null,
        padding: EdgeInsets.all(compact ? AppSpacing.s3 : AppSpacing.s5),
        itemCount: _items.length + extraRows,
        separatorBuilder: (_, __) =>
            SizedBox(height: compact ? AppSpacing.s2 : AppSpacing.s4),
        itemBuilder: (context, i) {
          if (_staleAt != null && i == 0) {
            return Text(
              '📥 Showing saved reports from ${cacheAge(_staleAt!)} — may be out of date.',
              style: AppTypography.caption.copyWith(
                  color: Theme.of(context).colorScheme.onSurfaceVariant),
            );
          }
          final ri = _staleAt != null ? i - 1 : i;
          if (ri >= _items.length) {
            if (_cursor == null) {
              return Padding(
                padding: const EdgeInsets.all(AppSpacing.s4),
                child: Center(
                  child: Text(
                    '✓ You’re caught up — keep scrolling for the latest',
                    style: AppTypography.caption.copyWith(
                        color: Theme.of(context).colorScheme.onSurfaceVariant),
                  ),
                ),
              );
            }
            return const Padding(
              padding: EdgeInsets.all(AppSpacing.s4),
              child: Center(child: CircularProgressIndicator()),
            );
          }
          final c = _items[ri];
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
              // Text-first on very poor links — media waits for the user.
              if (!poor && media.isNotEmpty && (media.first as Map)['kind'] == 'IMAGE')
                ClipRRect(
                  borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
                  child: Image.network(
                    (media.first['thumbnailUrl'] ?? media.first['url']) as String,
                    height: 180, fit: BoxFit.cover,
                    // Lite profiles decode small — bounded image memory.
                    cacheWidth: PerfMonitor.instance.imageCacheWidth,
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

/// Cold-load placeholder — mirrors a report card's shape (avatar row, title,
/// body lines, action row) so the layout doesn't shift when content lands.
class _FeedCardSkeleton extends StatelessWidget {
  const _FeedCardSkeleton();

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(AppSpacing.s4),
      decoration: BoxDecoration(
        color: scheme.surfaceContainer,
        borderRadius: BorderRadius.circular(AppRadius.lg.toDouble()),
      ),
      child: const Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            OiSkeleton(width: 36, height: 36, circle: true),
            SizedBox(width: AppSpacing.s3),
            Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              OiSkeleton(width: 120, height: 12),
              SizedBox(height: 6),
              OiSkeleton(width: 80, height: 10),
            ]),
          ]),
          SizedBox(height: AppSpacing.s4),
          OiSkeleton(width: double.infinity, height: 14),
          SizedBox(height: 8),
          OiSkeleton(width: 240, height: 14),
          SizedBox(height: 8),
          OiSkeleton(width: 160, height: 12),
          SizedBox(height: AppSpacing.s4),
          Row(children: [
            OiSkeleton(width: 60, height: 12),
            SizedBox(width: AppSpacing.s5),
            OiSkeleton(width: 60, height: 12),
            SizedBox(width: AppSpacing.s5),
            OiSkeleton(width: 60, height: 12),
          ]),
        ],
      ),
    );
  }
}
