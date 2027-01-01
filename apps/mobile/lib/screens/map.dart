import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:go_router/go_router.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../app/api.dart';
import '../app/perf.dart';
import '../app/prefs.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/glass.dart';
import '../design_system/motion.dart';
import '../design_system/theme.dart';
import '../design_system/tokens.dart';

/// CARTO Dark Matter raster tiles for the dark intelligence theme —
/// mirrors the web basemap; provider/licensing in docs/MAP-PROVIDERS.md.
const _tileUrl = 'https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png';
const _liteKey = 'oi-map-lite';

/// Intel map — server-side clustered markers over dark tiles. Floating
/// glass filter panel (collapsible), geo search for exploration without
/// sharing GPS, glass preview sheet, gently pulsing rings on developing
/// situations only, and a persisted lite mode for low-end devices.
class MapScreen extends StatefulWidget {
  const MapScreen({super.key});

  @override
  State<MapScreen> createState() => _MapScreenState();
}

class _MapScreenState extends State<MapScreen> {
  final _mapController = MapController();
  final _markerBounds = _BoundsTracker();
  final _searchCtrl = TextEditingController();

  List<Map<String, dynamic>> _clusters = [];
  List<Map<String, dynamic>> _markers = [];
  List<Map<String, dynamic>> _categories = [];
  List<Map<String, dynamic>> _geoHits = [];
  String? _categoryId;
  bool _verifiedOnly = false;
  bool _developingOnly = false;
  String _timeframe = 'all'; // 24h | 7d | all
  bool _loading = false;
  bool _panelOpen = false;
  bool _lite = false;
  Timer? _debounce;
  Timer? _searchDebounce;

  @override
  void initState() {
    super.initState();
    UserPrefs.instance.markExplored('map');
    _loadCategories();
    SharedPreferences.getInstance().then((p) {
      if (mounted) {
        setState(() =>
            _lite = (p.getBool(_liteKey) ?? false) || PerfMonitor.instance.mapLite);
      }
    });
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _searchDebounce?.cancel();
    _searchCtrl.dispose();
    _mapController.dispose();
    super.dispose();
  }

  Future<void> _loadCategories() async {
    final r = await AuthState.instance.call('GET', '/v1/categories');
    if (r.ok && mounted) {
      final rows = r.data is List ? r.data as List : (r.data['items'] as List?) ?? [];
      setState(() => _categories = rows.cast<Map<String, dynamic>>());
    }
  }

  Future<void> _refresh() async {
    if (_loading) return;
    setState(() => _loading = true);
    final b = _markerBounds;
    final zoom = _mapController.camera.zoom.floor();
    var path = '/v1/map/markers?minLng=${b.west}&minLat=${b.south}'
        '&maxLng=${b.east}&maxLat=${b.north}&zoom=$zoom';
    if (_categoryId != null) path += '&categoryId=$_categoryId';
    if (_verifiedOnly) path += '&verification=VERIFIED';
    if (_developingOnly) path += '&incidentStatus=DEVELOPING';
    if (_timeframe != 'all') {
      final hours = {'24h': 24, '7d': 168, '30d': 720}[_timeframe]!;
      path += '&since=${DateTime.now().subtract(Duration(hours: hours)).toIso8601String()}';
    }
    final r = await AuthState.instance.call('GET', path);
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (r.ok) {
        final data = r.data as Map<String, dynamic>;
        _clusters = data['type'] == 'clusters'
            ? (data['items'] as List).cast<Map<String, dynamic>>() : [];
        _markers = data['type'] == 'markers'
            ? (data['items'] as List).cast<Map<String, dynamic>>() : [];
      }
    });
  }

  void _onPositionChanged(MapCamera cam, bool hasGesture) {
    _markerBounds.update(cam);
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), _refresh);
  }

  void _geoSearch(String q) {
    _searchDebounce?.cancel();
    if (q.trim().length < 2) {
      setState(() => _geoHits = []);
      return;
    }
    _searchDebounce = Timer(const Duration(milliseconds: 250), () async {
      final r = await AuthState.instance
          .call('GET', '/v1/geography/search?q=${Uri.encodeQueryComponent(q.trim())}');
      if (mounted && r.ok) {
        setState(() => _geoHits = (r.data as List).cast<Map<String, dynamic>>());
      }
    });
  }

  static const _geoParam = {
    'COUNTRY': 'countryId', 'ADMIN_AREA': 'adminAreaId',
    'LOCALITY': 'localityId', 'LANDMARK': 'landmarkId',
  };
  static const _geoZoom = {
    'COUNTRY': 4.5, 'ADMIN_AREA': 7.0, 'LOCALITY': 11.0, 'LANDMARK': 13.0,
  };

  Future<void> _flyTo(Map<String, dynamic> hit) async {
    final type = hit['type'] as String;
    setState(() => _geoHits = []);
    _searchCtrl.text = hit['name'] as String;
    final r = await AuthState.instance.call(
        'GET', '/v1/geography/representative-point?${_geoParam[type]}=${hit['id']}');
    if (!mounted || !r.ok) return;
    final lng = (r.data['lng'] as num).toDouble();
    final lat = (r.data['lat'] as num).toDouble();
    _mapController.move(LatLng(lat, lng), _geoZoom[type] ?? 8);
  }

  Color _catColor(String? key) =>
      context.categoryColors[key ?? 'general'] ?? context.categoryColors['general']!;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final markers = <Marker>[
      for (final c in _clusters)
        Marker(
          point: LatLng((c['cell_lat'] as num).toDouble(), (c['cell_lng'] as num).toDouble()),
          width: 48, height: 48,
          child: GestureDetector(
            onTap: () => _mapController.move(
                LatLng((c['cell_lat'] as num).toDouble(), (c['cell_lng'] as num).toDouble()),
                _mapController.camera.zoom + 2.5),
            child: Container(
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: _catColor(c['top_category_key'] as String?).withValues(alpha: 0.85),
                border: Border.all(
                  color: (c['developing_count'] as num? ?? 0) > 0
                      ? const Color(0xFFF4B84A)
                      : const Color(0x9904080E),
                  width: 1.5,
                ),
              ),
              alignment: Alignment.center,
              child: Text('${c['count']}',
                  style: const TextStyle(color: Colors.white, fontSize: 13,
                      fontWeight: FontWeight.bold)),
            ),
          ),
        ),
      for (final m in _markers)
        Marker(
          point: LatLng((m['lat'] as num).toDouble(), (m['lng'] as num).toDouble()),
          width: _lite ? 32 : 44, height: _lite ? 32 : 44,
          child: GestureDetector(
            onTap: () => _preview(m),
            child: _IntelMarker(
              color: _catColor(m['category_key'] as String?),
              ringed: m['incident_status'] == 'DEVELOPING' ||
                  m['incident_status'] == 'ESCALATING' ||
                  m['incident_status'] == 'ACTIVE',
              animate: !_lite && !OiMotion.reduce(context),
            ),
          ),
        ),
    ];

    return ScreenScaffold(
      title: 'Map',
      actions: [
        IconButton(
          icon: const Icon(Icons.my_location),
          tooltip: 'Center on me',
          onPressed: () => _mapController.move(
              const LatLng(6.5244, 3.3792), 11), // device GPS lands with permissions prompt
        ),
      ],
      child: Stack(
        children: [
          FlutterMap(
            mapController: _mapController,
            options: MapOptions(
              initialCenter: const LatLng(6.5244, 3.3792), // Lagos
              initialZoom: 4,
              onMapReady: () {
                _markerBounds.update(_mapController.camera);
                _refresh();
              },
              onPositionChanged: _onPositionChanged,
            ),
            children: [
              TileLayer(
                urlTemplate: _tileUrl,
                userAgentPackageName: 'com.ourintel.app',
              ),
              MarkerLayer(markers: markers),
              const RichAttributionWidget(
                attributions: [
                  TextSourceAttribution('© OpenStreetMap contributors © CARTO'),
                ],
              ),
            ],
          ),

          // Floating geo search — explore without sharing GPS.
          Positioned(
            top: AppSpacing.s4, left: AppSpacing.s4, right: AppSpacing.s4,
            child: Column(
              children: [
                GlassPanel(
                  variant: GlassVariant.floating,
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
                  child: TextField(
                    controller: _searchCtrl,
                    onChanged: _geoSearch,
                    style: AppTypography.meta.copyWith(color: scheme.onSurface),
                    decoration: InputDecoration(
                      border: InputBorder.none,
                      icon: Icon(Icons.search, size: 18, color: scheme.onSurfaceVariant),
                      hintText: 'Explore a country, region, city…',
                      hintStyle:
                          AppTypography.meta.copyWith(color: scheme.onSurfaceVariant),
                      suffixIcon: _searchCtrl.text.isEmpty
                          ? null
                          : IconButton(
                              icon: const Icon(Icons.close, size: 16),
                              onPressed: () {
                                _searchCtrl.clear();
                                setState(() => _geoHits = []);
                              },
                            ),
                    ),
                  ),
                ),
                if (_geoHits.isNotEmpty)
                  GlassPanel(
                    variant: GlassVariant.floating,
                    padding: EdgeInsets.zero,
                    child: Column(
                      children: [
                        for (final h in _geoHits.take(6))
                          ListTile(
                            dense: true,
                            title: Text(h['name'] as String,
                                style: AppTypography.meta
                                    .copyWith(fontWeight: FontWeight.w600)),
                            subtitle: Text(
                              '${(h['type'] as String).toLowerCase().replaceAll('_', ' ')}'
                              '${(h['path'] as List? ?? []).isNotEmpty ? ' · ${(h['path'] as List).join(' › ')}' : ''}',
                              style: AppTypography.caption
                                  .copyWith(color: scheme.onSurfaceVariant),
                            ),
                            onTap: () => _flyTo(h),
                          ),
                      ],
                    ),
                  ),
              ],
            ),
          ),

          // Floating filter toggle + collapsible panel.
          Positioned(
            left: AppSpacing.s4, bottom: AppSpacing.s5,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(
                  width: MediaQuery.of(context).size.width - 32,
                  child: const OiHint(
                    id: 'map-tap',
                    text: "Tap a marker to see what's happening there. Search any place — no GPS needed.",
                  ),
                ),
                if (_panelOpen)
                  SizedBox(
                    width: MediaQuery.of(context).size.width - 32,
                    child: GlassPanel(
                      variant: GlassVariant.floating,
                      padding: const EdgeInsets.all(AppSpacing.s4),
                      child: Wrap(
                        spacing: AppSpacing.s2, runSpacing: AppSpacing.s2,
                        children: [
                          FilterChipOi(label: 'All', active: _categoryId == null,
                              onTap: () { setState(() => _categoryId = null); _refresh(); }),
                          for (final c in _categories.take(6))
                            FilterChipOi(
                              label: c['label'] as String,
                              active: _categoryId == c['id'],
                              onTap: () {
                                setState(() =>
                                    _categoryId = _categoryId == c['id'] ? null : c['id'] as String?);
                                _refresh();
                              },
                            ),
                          FilterChipOi(label: 'Verified', active: _verifiedOnly,
                              onTap: () { setState(() => _verifiedOnly = !_verifiedOnly); _refresh(); }),
                          FilterChipOi(label: 'Developing', active: _developingOnly,
                              onTap: () { setState(() => _developingOnly = !_developingOnly); _refresh(); }),
                          for (final tf in ['24h', '7d', 'all'])
                            FilterChipOi(label: tf, active: _timeframe == tf,
                                onTap: () { setState(() => _timeframe = tf); _refresh(); }),
                          FilterChipOi(
                            label: 'Lite mode', active: _lite,
                            onTap: () async {
                              final v = !_lite;
                              setState(() => _lite = v);
                              (await SharedPreferences.getInstance()).setBool(_liteKey, v);
                            },
                          ),
                        ],
                      ),
                    ),
                  ),
                const SizedBox(height: AppSpacing.s3),
                OiPressable(
                  onTap: () {
                    OiHaptics.select();
                    setState(() => _panelOpen = !_panelOpen);
                  },
                  child: GlassPanel(
                    variant: GlassVariant.floating,
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.tune, size: 16, color: scheme.primary),
                        const SizedBox(width: 6),
                        Text('Filters', style: AppTypography.meta),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),

          if (_loading)
            const Positioned(top: 72, right: 16,
                child: SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))),
        ],
      ),
    );
  }

  void _preview(Map<String, dynamic> m) {
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (ctx) => Padding(
        padding: const EdgeInsets.all(AppSpacing.s4),
        child: GlassPanel(
          variant: GlassVariant.floating,
          padding: const EdgeInsets.all(AppSpacing.s5),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                '${m['country_iso2'] ?? ''} · ${m['area_name'] ?? ''}'
                '${m['locality_name'] != null ? ' · ${m['locality_name']}' : ''}',
                style: AppTypography.meta,
              ),
              if (m['category_label'] != null)
                Padding(
                  padding: const EdgeInsets.only(top: AppSpacing.s2),
                  child: Text((m['category_label'] as String).toUpperCase(),
                      style: AppTypography.overline
                          .copyWith(color: _catColor(m['category_key'] as String?))),
                ),
              if (m['title'] != null) ...[
                const SizedBox(height: AppSpacing.s2),
                Text(m['title'] as String, style: AppTypography.titleSection),
              ],
              const SizedBox(height: AppSpacing.s3),
              Text((m['description'] ?? '') as String,
                  style: AppTypography.bodySmall, maxLines: 4, overflow: TextOverflow.ellipsis),
              const SizedBox(height: AppSpacing.s3),
              Wrap(spacing: AppSpacing.s3, children: [
                if (m['verification_status'] != null)
                  VerificationBadge(status: (m['verification_status'] as String).toLowerCase()),
                if (m['incident_status'] != null)
                  StatusIndicator(status: (m['incident_status'] as String).toLowerCase()),
                if (m['published_at'] != null)
                  Text(_rel(m['published_at'] as String),
                      style: AppTypography.caption
                          .copyWith(color: Theme.of(context).colorScheme.onSurfaceVariant)),
              ]),
              const SizedBox(height: AppSpacing.s4),
              Row(children: [
                Expanded(
                  child: ElevatedButton(
                    onPressed: () {
                      Navigator.of(ctx).pop();
                      context.push(AppRoutes.intel(m['id'] as String));
                    },
                    child: const Text('Open Intel'),
                  ),
                ),
                const SizedBox(width: AppSpacing.s3),
                if (AuthState.instance.signedIn && m['locality_id'] != null)
                  OutlinedButton(
                    onPressed: () async {
                      OiHaptics.select();
                      await AuthState.instance.call('POST',
                          '/v1/social/geo/LOCALITY/${m['locality_id']}/follow');
                      if (ctx.mounted) Navigator.of(ctx).pop();
                    },
                    child: const Text('Follow area'),
                  ),
              ]),
            ],
          ),
        ),
      ),
    );
  }

  String _rel(String iso) {
    final s = DateTime.now().difference(DateTime.parse(iso)).inSeconds;
    if (s < 60) return '${s}s ago';
    if (s < 3600) return '${s ~/ 60}m ago';
    if (s < 86400) return '${s ~/ 3600}h ago';
    return '${s ~/ 86400}d ago';
  }
}

/// Intel marker — category dot; a subtle expanding ring only for
/// active/developing situations (off entirely in lite mode / reduced
/// motion). Single controller per visible ringed marker — markers only
/// render individually at high zoom, so count is small.
class _IntelMarker extends StatefulWidget {
  const _IntelMarker({required this.color, required this.ringed, required this.animate});

  final Color color;
  final bool ringed;
  final bool animate;

  @override
  State<_IntelMarker> createState() => _IntelMarkerState();
}

class _IntelMarkerState extends State<_IntelMarker> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(
    vsync: this, duration: const Duration(milliseconds: 1800))..repeat();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final dot = Container(
      width: 18, height: 18,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: widget.color,
        border: Border.all(color: Colors.white.withValues(alpha: 0.95), width: 2),
      ),
    );
    if (!widget.ringed) return Center(child: dot);
    if (!widget.animate) {
      return Center(
        child: Container(
          width: 30, height: 30,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            border: Border.all(color: const Color(0xFFF4B84A), width: 2),
          ),
          child: Center(child: dot),
        ),
      );
    }
    return AnimatedBuilder(
      animation: _c,
      builder: (context, _) {
        final t = _c.value; // 0..1
        return Center(
          child: SizedBox(
            width: 44, height: 44,
            child: Stack(alignment: Alignment.center, children: [
              Opacity(
                opacity: 0.55 * (1 - t),
                child: Transform.scale(
                  scale: 0.6 + t * 1.4,
                  child: Container(
                    width: 18, height: 18,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      border: Border.all(color: const Color(0xFFF4B84A), width: 1.5),
                    ),
                  ),
                ),
              ),
              dot,
            ]),
          ),
        );
      },
    );
  }
}

/// Cheap bbox tracker — FlutterMap's camera exposes LatLngBounds.
class _BoundsTracker {
  double west = -180, south = -90, east = 180, north = 90;
  void update(MapCamera cam) {
    final b = cam.visibleBounds;
    west = b.west; south = b.south; east = b.east; north = b.north;
  }
}
