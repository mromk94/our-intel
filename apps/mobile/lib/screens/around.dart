import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:go_router/go_router.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../app/api.dart';
import '../app/prefs.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/theme.dart';
import '../design_system/motion.dart';
import '../design_system/tokens.dart';

const _tileUrl = 'https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png';
const _storeKey = 'oi-around-v1';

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

String _fmtDist(num? m) {
  if (m == null) return '';
  if (m < 1000) return '${(m / 10).round() * 10}m';
  return m < 9500
      ? '${(m / 1000).toStringAsFixed(1)}km'
      : '${(m / 1000).round()}km';
}

const _modes = <String, String>{
  'AROUND': 'Around me',
  'NEIGHBOURHOOD': 'Neighbourhood',
  'CITY': 'City',
  'REGION': 'Region',
};

/// API enum → VerificationBadge key.
String _badgeKey(String? status) => switch (status) {
      'CORROBORATED' => 'corroborated',
      'VERIFIED' => 'verified',
      'DISPUTED' => 'disputed',
      'FALSE_OR_RETRACTED' => 'falseOrRetracted',
      _ => 'unverified',
    };

/// AROUND YOU (Prompt 15) — local discovery without requiring GPS.
/// Anchor via place search / explicit location / home locality (server
/// fallback); tiered sections, mini-map ring, nearby-area suggestions
/// and a one-tap location watch.
class AroundScreen extends StatefulWidget {
  const AroundScreen({super.key, this.initialMode});

  /// Deep-link entry: `/around?mode=NEIGHBOURHOOD` opens a specific
  /// discovery mode (used by the "My area" shortcut).
  final String? initialMode;

  @override
  State<AroundScreen> createState() => _AroundScreenState();
}

class _AroundScreenState extends State<AroundScreen> {
  final _mapController = MapController();
  final _searchCtrl = TextEditingController();

  Map<String, dynamic>? _pick; // {localityId|adminAreaId|lat,lng,label}
  String _mode = 'AROUND';
  String? _categoryId;
  Map<String, dynamic>? _data;
  List<Map<String, dynamic>> _geoHits = [];
  bool _loading = false;
  String? _error;
  bool _locating = false;
  bool _searching = false;
  bool _followed = false;
  bool _followBusy = false;
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    UserPrefs.instance.markExplored('around');
    if (widget.initialMode != null && _modes.containsKey(widget.initialMode)) {
      _mode = widget.initialMode!;
    }
    SharedPreferences.getInstance().then((p) {
      final raw = p.getString(_storeKey);
      if (raw != null && mounted) {
        try {
          setState(() =>
              _pick = Map<String, dynamic>.from(jsonDecode(raw) as Map));
        } catch (_) {/* ignore */}
      }
      _load();
    });
  }

  Future<void> _savePick(Map<String, dynamic>? pick) async {
    final p = await SharedPreferences.getInstance();
    if (pick == null) {
      await p.remove(_storeKey);
    } else {
      await p.setString(_storeKey, jsonEncode(pick));
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final q = <String, String>{'mode': _mode};
    if (_pick?['localityId'] != null) {
      q['localityId'] = '${_pick!['localityId']}';
    } else if (_pick?['adminAreaId'] != null) {
      q['adminAreaId'] = '${_pick!['adminAreaId']}';
    } else if (_pick?['lat'] != null && _pick?['lng'] != null) {
      q['lat'] = '${_pick!['lat']}';
      q['lng'] = '${_pick!['lng']}';
    }
    if (_categoryId != null) q['categoryId'] = _categoryId!;
    final r = await AuthState.instance
        .call('GET', '/v1/map/around?${Uri(queryParameters: q).query}');
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (r.ok && r.data is Map) {
        _data = Map<String, dynamic>.from(r.data as Map);
      } else {
        _error = r.error ?? 'Could not load the area.';
      }
    });
    _syncFollow();
    _fitMap();
  }

  Future<void> _syncFollow() async {
    final f = _data?['follow'] as Map?;
    if (f == null || AuthState.instance.me == null) {
      if (mounted) setState(() => _followed = false);
      return;
    }
    final r = await AuthState.instance.call('GET', '/v1/social/geo/following');
    if (!mounted || !r.ok) return;
    final rows = (r.data as List?) ?? const [];
    setState(() => _followed = rows.any((x) =>
        x is Map &&
        x['targetType'] == f['type'] &&
        (x['target'] as Map?)?['id'] == f['id']));
  }

  Future<void> _toggleFollow() async {
    final f = _data?['follow'] as Map?;
    if (f == null || _followBusy) return;
    setState(() => _followBusy = true);
    final r = _followed
        ? await AuthState.instance
            .call('DELETE', '/v1/social/geo/${f['type']}/${f['id']}/follow')
        : await AuthState.instance
            .call('POST', '/v1/social/geo/${f['type']}/${f['id']}/follow');
    if (mounted && r.ok) {
      setState(() => _followed = !_followed);
      OiHaptics.success();
    }
    if (mounted) setState(() => _followBusy = false);
  }

  void _onGeo(String v) {
    _debounce?.cancel();
    if (v.trim().length < 2) {
      setState(() => _geoHits = []);
      return;
    }
    _debounce = Timer(const Duration(milliseconds: 300), () async {
      final r = await AuthState.instance.call('GET',
          '/v1/geography/search?q=${Uri.encodeQueryComponent(v.trim())}&limit=6');
      if (!mounted || !r.ok) return;
      final d = r.data;
      setState(() => _geoHits = d is List
          ? d.cast<Map<String, dynamic>>()
          : ((d as Map?)?['items'] as List? ?? const [])
              .cast<Map<String, dynamic>>());
    });
  }

  Future<void> _useLocation() async {
    setState(() => _locating = true);
    try {
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied) {
        perm = await Geolocator.requestPermission();
      }
      if (perm == LocationPermission.denied ||
          perm == LocationPermission.deniedForever) {
        if (mounted) setState(() => _locating = false);
        return;
      }
      final pos = await Geolocator.getCurrentPosition(
          locationSettings:
              const LocationSettings(accuracy: LocationAccuracy.low));
      final next = <String, dynamic>{
        'lat': pos.latitude,
        'lng': pos.longitude,
        'label': 'Your position',
      };
      setState(() {
        _pick = next;
        _locating = false;
        _searching = false;
      });
      await _savePick(next);
      await _load();
    } catch (_) {
      if (mounted) setState(() => _locating = false);
    }
  }

  void _applyHit(Map<String, dynamic> h) {
    final type = h['type'] as String?;
    final next = <String, dynamic>{'label': h['name']};
    if (type == 'ADMIN_AREA' || type == 'COUNTRY') {
      next['adminAreaId'] = h['id'];
    } else {
      next['localityId'] = h['id'];
    }
    setState(() {
      _pick = next;
      _searching = false;
      _geoHits = [];
      _searchCtrl.clear();
    });
    _savePick(next);
    _load();
  }

  void _fitMap() {
    final a = _data?['anchor'] as Map?;
    if (a == null) return;
    final km = ((_data?['scope'] as Map?)?['radiusKm'] as num? ?? 10).toDouble();
    final zoom = km <= 6
        ? 12.5
        : km <= 15
            ? 11.5
            : km <= 45
                ? 10.0
                : 8.0;
    try {
      _mapController.move(
          LatLng((a['lat'] as num).toDouble(), (a['lng'] as num).toDouble()),
          zoom);
    } catch (_) {/* controller not ready yet */}
  }

  List<Map<String, dynamic>> _section(String key) =>
      (((_data?['sections'] as Map?)?[key]) as List? ?? const [])
          .cast<Map<String, dynamic>>();

  @override
  void dispose() {
    _debounce?.cancel();
    _searchCtrl.dispose();
    _mapController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final anchor = _data?['anchor'] as Map?;
    final stats = _data?['stats'] as Map?;
    final restricted = _data?['restricted'] == true;
    final follow = _data?['follow'] as Map?;
    final signedIn = AuthState.instance.me != null;
    final timeline = ((_data?['timeline']) as List? ?? const [])
        .cast<Map<String, dynamic>>();
    final areas =
        (((_data?['suggestions'] as Map?)?['areas']) as List? ?? const [])
            .cast<Map<String, dynamic>>();
    final cats =
        (((_data?['suggestions'] as Map?)?['categories']) as List? ?? const [])
            .cast<Map<String, dynamic>>();
    final items = [
      ..._section('incidents'),
      ..._section('developing'),
      ..._section('community')
    ];

    final markers = <Marker>[
      for (final r in items)
        Marker(
          point: LatLng(
              (r['lat'] as num).toDouble(), (r['lng'] as num).toDouble()),
          width: 10, height: 10,
          child: Container(
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: context.categoryColors[
                      r['category_key'] as String? ?? 'general'] ??
                  scheme.primary,
              border: Border.all(color: const Color(0xFF04080E), width: 1),
            ),
          ),
        ),
    ];
    final circles = <CircleMarker>[
      if (anchor != null)
        CircleMarker(
          point: LatLng((anchor['lat'] as num).toDouble(),
              (anchor['lng'] as num).toDouble()),
          radius: (((_data?['scope'] as Map?)?['radiusKm'] as num? ?? 10) *
                  1000)
              .toDouble(),
          useRadiusInMeter: true,
          color: scheme.primary.withValues(alpha: 0.08),
          borderColor: scheme.primary.withValues(alpha: 0.4),
          borderStrokeWidth: 1.2,
        ),
    ];

    return ScreenScaffold(
      title: 'Around You',
      phase: _loading && _data == null
          ? ScreenPhase.loading
          : _error != null && _data == null
              ? ScreenPhase.error
              : ScreenPhase.ready,
      loadingLabel: "Checking what's near you…",
      errorMessage: _error,
      onRetry: _load,
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s4),
        children: [
          /* ---- anchor + scope ---- */
          Row(children: [
            Expanded(
              child: InkWell(
                borderRadius: BorderRadius.circular(12),
                onTap: () => setState(() => _searching = !_searching),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Row(children: [
                    Icon(Icons.radar, color: scheme.primary, size: 20),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        anchor?['name'] as String? ??
                            (_pick?['label'] as String? ?? 'Choose a place'),
                        style: AppTypography.titleCard
                            .copyWith(color: scheme.primary),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (anchor != null)
                      Text(
                        switch (anchor['source']) {
                          'picked' => 'picked',
                          'coords' => 'your pin',
                          'home' => 'home',
                          'popular' => 'popular',
                          _ => '',
                        },
                        style: AppTypography.caption,
                      ),
                    const Icon(Icons.keyboard_arrow_down, size: 18),
                  ]),
                ),
              ),
            ),
          ]),

          if (_searching) ...[
            TextField(
              controller: _searchCtrl,
              autofocus: true,
              onChanged: _onGeo,
              decoration: const InputDecoration(
                hintText: 'Search a city, neighbourhood or country…',
                prefixIcon: Icon(Icons.search, size: 18),
                isDense: true,
              ),
            ),
            for (final h in _geoHits.take(6))
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.place_outlined, size: 18),
                title: Text(h['name'] as String? ?? ''),
                subtitle: Text(
                    ((h['path'] as List?) ?? const [])
                        .where((x) => x != h['name'])
                        .join(' · '),
                    style: AppTypography.caption),
                onTap: () => _applyHit(h),
              ),
            Text('Browse anywhere — exact GPS only if you tap the button.',
                style: AppTypography.caption),
          ],

          const SizedBox(height: AppSpacing.s3),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              for (final m in _modes.entries)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: FilterChipOi(
                    label: m.value,
                    active: _mode == m.key,
                    onTap: () {
                      OiHaptics.select();
                      setState(() => _mode = m.key);
                      _load();
                    },
                  ),
                ),
            ]),
          ),
          const SizedBox(height: AppSpacing.s3),
          Row(children: [
            Expanded(
              child: OutlinedButton.icon(
                icon: const Icon(Icons.my_location, size: 16),
                label: Text(_locating ? 'Locating…' : 'Use my location'),
                onPressed: _locating ? null : _useLocation,
              ),
            ),
            const SizedBox(width: 8),
            if (follow != null)
              Expanded(
                child: FilledButton.icon(
                  icon: Icon(
                      _followed ? Icons.notifications_active : Icons.notifications_none,
                      size: 16),
                  label: Text(signedIn
                      ? (_followed ? 'Watching' : 'Watch area')
                      : 'Sign in to watch'),
                  onPressed: signedIn
                      ? (_followBusy ? null : _toggleFollow)
                      : () => context.push('/auth/login'),
                ),
              ),
          ]),

          if (stats != null) ...[
            const SizedBox(height: AppSpacing.s3),
            Text(
              '${stats['total']} reports · ${stats['last24h']} in 24h · '
              '${stats['developing']} developing · ${stats['verified']} verified',
              style: AppTypography.caption,
            ),
          ],

          if (cats.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.s3),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(children: [
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: FilterChipOi(
                    label: 'All topics',
                    active: _categoryId == null,
                    onTap: () {
                      setState(() => _categoryId = null);
                      _load();
                    },
                  ),
                ),
                for (final c in cats)
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: FilterChipOi(
                      label: c['label'] as String? ?? '',
                      count: (c['count'] as num?)?.toInt(),
                      active: _categoryId == c['id'],
                      onTap: () {
                        setState(() => _categoryId =
                            _categoryId == c['id'] ? null : c['id'] as String?);
                        _load();
                      },
                    ),
                  ),
              ]),
            ),
          ],

          if (restricted) ...[
            const SizedBox(height: AppSpacing.s4),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: scheme.surfaceContainerHighest,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Text(
                "Reports in this country aren't visible at your current access level.",
                style: AppTypography.caption,
              ),
            ),
          ],

          /* ---- mini map ---- */
          if (anchor != null) ...[
            const SizedBox(height: AppSpacing.s4),
            ClipRRect(
              borderRadius: BorderRadius.circular(16),
              child: SizedBox(
                height: 200,
                child: FlutterMap(
                  mapController: _mapController,
                  options: MapOptions(
                    initialCenter: LatLng((anchor['lat'] as num).toDouble(),
                        (anchor['lng'] as num).toDouble()),
                    initialZoom: 11,
                    interactionOptions: const InteractionOptions(
                        flags: InteractiveFlag.pinchZoom | InteractiveFlag.drag),
                  ),
                  children: [
                    TileLayer(
                        urlTemplate: _tileUrl,
                        userAgentPackageName: 'com.ourintel.app'),
                    CircleLayer(circles: circles),
                    MarkerLayer(markers: markers),
                    const RichAttributionWidget(attributions: [
                      TextSourceAttribution('© OpenStreetMap contributors © CARTO'),
                    ]),
                  ],
                ),
              ),
            ),
          ],

          /* ---- timeline ---- */
          if (timeline.any((b) => (b['count'] as num? ?? 0) > 0)) ...[
            const SizedBox(height: AppSpacing.s4),
            Text('Last 72 hours', style: AppTypography.overline),
            const SizedBox(height: 6),
            SizedBox(
              height: 44,
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  for (final b in timeline)
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.only(right: 2),
                        child: _TlBar(
                          count: (b['count'] as num? ?? 0).toInt(),
                          incidents: (b['incidents'] as num? ?? 0).toInt(),
                          max: timeline.fold<int>(
                              1,
                              (m, x) =>
                                  (x['count'] as num? ?? 0) > m
                                      ? (x['count'] as num).toInt()
                                      : m),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ],

          /* ---- sections ---- */
          if (items.isEmpty && !_loading && !restricted)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 32),
              child: EmptyView(
                icon: Icons.radar,
                title: 'Nothing new in this area yet.',
                body: _categoryId != null
                    ? 'Nothing in this topic — try All topics or a wider scope.'
                    : 'Widen the scope or check a nearby area.',
              ),
            ),

          ..._sectionView(context, 'Happening now', _section('incidents'),
              const Color(0xFFF45D6A)),
          ..._sectionView(context, 'Still developing', _section('developing'),
              scheme.primary),
          ..._sectionView(
              context, 'Community & info', _section('community'), null),

          /* ---- nearby areas ---- */
          if (areas.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.s4),
            Text('Nearby areas', style: AppTypography.overline),
            for (final a in areas.take(6))
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(a['name'] as String? ?? ''),
                subtitle: a['area_name'] != null
                    ? Text(a['area_name'] as String,
                        style: AppTypography.caption)
                    : null,
                trailing: Text(_fmtDist(((a['distance_km'] as num? ?? 0) * 1000)),
                    style: AppTypography.caption),
                onTap: () {
                  final next = {
                    'localityId': a['id'],
                    'label': a['name'],
                  };
                  setState(() => _pick = next);
                  _savePick(next);
                  _load();
                },
              ),
          ],
          const SizedBox(height: 32),
        ],
      ),
    );
  }

  List<Widget> _sectionView(
      BuildContext context, String title, List<Map<String, dynamic>> rows,
      [Color? color]) {
    if (rows.isEmpty) return const [];
    final scheme = Theme.of(context).colorScheme;
    return [
      const SizedBox(height: AppSpacing.s4),
      Row(children: [
        Container(
          width: 8, height: 8,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: color ?? scheme.onSurfaceVariant,
          ),
        ),
        const SizedBox(width: 8),
        Text(title, style: AppTypography.overline.copyWith(color: color)),
      ]),
      const SizedBox(height: 4),
      for (final r in rows)
        _AroundTile(item: r, onTap: () => context.push('/intel/${r['id']}')),
    ];
  }
}

class _AroundTile extends StatelessWidget {
  const _AroundTile({required this.item, required this.onTap});
  final Map<String, dynamic> item;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final cat = item['category_key'] as String? ?? 'general';
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(
            width: 8, height: 8,
            margin: const EdgeInsets.only(top: 5),
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: context.categoryColors[cat] ?? scheme.primary,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(item['title'] as String? ?? item['public_ref'] as String? ?? '',
                  style: AppTypography.titleCard,
                  maxLines: 1, overflow: TextOverflow.ellipsis),
              const SizedBox(height: 2),
              Text(
                [
                  item['locality_name'] ?? item['area_name'],
                  _fmtDist(item['distance_m'] as num?),
                  _relTime(item['published_at'] as String?),
                ].where((x) => x != null && x != '').join(' · '),
                style: AppTypography.caption,
              ),
            ]),
          ),
          VerificationBadge(
              status: _badgeKey(item['verification_status'] as String?)),
        ]),
      ),
    );
  }
}

class _TlBar extends StatelessWidget {
  const _TlBar({required this.count, required this.incidents, required this.max});
  final int count;
  final int incidents;
  final int max;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final h = count == 0 ? 0.06 : (count / max).clamp(0.08, 1.0);
    return FractionallySizedBox(
      heightFactor: h.toDouble(),
      alignment: Alignment.bottomCenter,
      child: Container(
        decoration: BoxDecoration(
          color: scheme.primary.withValues(alpha: 0.25),
          borderRadius: const BorderRadius.vertical(top: Radius.circular(3)),
        ),
        alignment: Alignment.bottomCenter,
        child: incidents > 0
            ? FractionallySizedBox(
                heightFactor: (incidents / count).clamp(0.0, 1.0).toDouble(),
                child: Container(
                    decoration:
                        const BoxDecoration(color: Color(0xFFF45D6A))))
            : null,
      ),
    );
  }
}
