import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:go_router/go_router.dart';
import 'package:latlong2/latlong.dart';

import '../app/api.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/theme.dart';
import '../design_system/tokens.dart';

/// OSM raster tiles for dev — provider/licensing in docs/MAP-PROVIDERS.md.
const _tileUrl = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

/// Intel map — server-side clustered markers over OSM tiles. The API picks
/// cluster-vs-marker mode from zoom; category fill + developing ring mirror
/// the web map's visual language.
class MapScreen extends StatefulWidget {
  const MapScreen({super.key});

  @override
  State<MapScreen> createState() => _MapScreenState();
}

class _MapScreenState extends State<MapScreen> {
  final _mapController = MapController();
  final _markerBounds = _BoundsTracker();

  List<Map<String, dynamic>> _clusters = [];
  List<Map<String, dynamic>> _markers = [];
  List<Map<String, dynamic>> _categories = [];
  String? _categoryId;
  bool _verifiedOnly = false;
  bool _developingOnly = false;
  String _timeframe = 'all'; // 24h | 7d | 30d | all
  bool _loading = false;
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    _loadCategories();
  }

  @override
  void dispose() {
    _debounce?.cancel();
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

  Color _catColor(String? key) =>
      context.categoryColors[key ?? 'general'] ?? context.categoryColors['general']!;

  @override
  Widget build(BuildContext context) {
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
                border: Border.all(color: Colors.black45, width: 1.5),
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
          width: 40, height: 40,
          child: GestureDetector(
            onTap: () => _preview(m),
            child: Container(
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: _catColor(m['category_key'] as String?),
                border: Border.all(
                  color: (m['incident_status'] == 'DEVELOPING' ||
                          m['incident_status'] == 'ESCALATING')
                      ? Colors.amber
                      : Colors.white,
                  width: 2.5,
                ),
              ),
              child: const Icon(Icons.circle, size: 8, color: Colors.white),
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
                attributions: [TextSourceAttribution('© OpenStreetMap contributors')],
              ),
            ],
          ),
          Positioned(
            top: AppSpacing.s4, left: AppSpacing.s4, right: AppSpacing.s4,
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: [
                  FilterChipOi(label: 'All', active: _categoryId == null,
                      onTap: () { setState(() => _categoryId = null); _refresh(); }),
                  for (final c in _categories.take(6)) ...[
                    const SizedBox(width: AppSpacing.s3),
                    FilterChipOi(
                      label: c['label'] as String,
                      active: _categoryId == c['id'],
                      onTap: () {
                        setState(() => _categoryId = _categoryId == c['id'] ? null : c['id'] as String?);
                        _refresh();
                      },
                    ),
                  ],
                  const SizedBox(width: AppSpacing.s3),
                  FilterChipOi(label: 'Verified', active: _verifiedOnly,
                      onTap: () { setState(() => _verifiedOnly = !_verifiedOnly); _refresh(); }),
                  const SizedBox(width: AppSpacing.s3),
                  FilterChipOi(label: 'Developing', active: _developingOnly,
                      onTap: () { setState(() => _developingOnly = !_developingOnly); _refresh(); }),
                  const SizedBox(width: AppSpacing.s3),
                  for (final tf in ['24h', '7d', 'all']) ...[
                    FilterChipOi(label: tf, active: _timeframe == tf,
                        onTap: () { setState(() => _timeframe = tf); _refresh(); }),
                    const SizedBox(width: AppSpacing.s3),
                  ],
                ],
              ),
            ),
          ),
          if (_loading)
            const Positioned(top: 60, right: 16,
                child: SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))),
        ],
      ),
    );
  }

  void _preview(Map<String, dynamic> m) {
    showModalBottomSheet(
      context: context,
      builder: (ctx) => SafeArea(
        child: Padding(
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
              ]),
              const SizedBox(height: AppSpacing.s4),
              Row(children: [
                Expanded(
                  child: ElevatedButton(
                    onPressed: () {
                      Navigator.of(ctx).pop();
                      context.push(AppRoutes.intel(m['id'] as String));
                    },
                    child: const Text('Open report'),
                  ),
                ),
                const SizedBox(width: AppSpacing.s3),
                if (AuthState.instance.signedIn && m['locality_id'] != null)
                  OutlinedButton(
                    onPressed: () async {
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
}

/// Cheap bbox tracker — FlutterMap's camera exposes LatLngBounds.
class _BoundsTracker {
  double west = -180, south = -90, east = 180, north = 90;
  void update(MapCamera cam) {
    final b = cam.visibleBounds;
    west = b.west; south = b.south; east = b.east; north = b.north;
  }
}
