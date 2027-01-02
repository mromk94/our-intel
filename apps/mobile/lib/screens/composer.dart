import 'dart:async';
import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import '../app/api.dart';
import '../app/offline.dart';
import '../app/prefs.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/motion.dart';
import '../design_system/plain.dart';
import '../design_system/theme.dart';
import '../design_system/tokens.dart';

/// Intel composer — a progressive, conversational report flow.
///
/// Steps: describe → where → category → media → review → success.
/// Server drafts autosave (POST /v1/intel/drafts → PATCH) and a
/// SharedPreferences mirror restores the draft after an interrupted
/// session. AI compose-suggestions surface as dismissible chips —
/// category, title, related open incidents — all rejectable.
/// Media uploads go direct to storage through presigned URLs.
class ReportComposerScreen extends StatefulWidget {
  const ReportComposerScreen({super.key});

  @override
  State<ReportComposerScreen> createState() => _ReportComposerScreenState();
}

class _Geo {
  const _Geo(this.id, this.name);
  final String id;
  final String name;
}

class _GeoHit {
  const _GeoHit(this.type, this.id, this.name, this.path);
  final String type; // COUNTRY|ADMIN_AREA|LOCALITY|LANDMARK
  final String id;
  final String name;
  final List<String> path;

  factory _GeoHit.fromJson(Map<String, dynamic> j) => _GeoHit(
        j['type'] as String? ?? 'COUNTRY',
        j['id'] as String,
        j['name'] as String,
        List<String>.from(j['path'] as List? ?? []),
      );

  Map<String, dynamic> toJson() =>
      {'type': type, 'id': id, 'name': name, 'path': path};
}

String _geoKindLabel(String type) => switch (type) {
      'COUNTRY' => 'COUNTRY',
      'ADMIN_AREA' => 'REGION',
      'LOCALITY' => 'CITY',
      'LANDMARK' => 'PLACE',
      _ => type,
    };

class _MediaItem {
  _MediaItem(this.name);
  final String name;
  /// Kept so an offline publish can queue the bytes themselves.
  PlatformFile? file;
  String? mediaId;
  String status = 'signing'; // signing|uploading|processing|ready|failed
  String? error;
}

class _Suggestions {
  Map<String, dynamic>? category; // {id,key,label}
  List<Map<String, dynamic>> subcategories = [];
  double confidence = 0;
  String? title;
  List<Map<String, dynamic>> incidents = [];
}

class _ReportComposerScreenState extends State<ReportComposerScreen> {
  static const _steps = [
    'Describe', 'Where', 'Category', 'Media', 'Review', 'Done',
  ];

  static const _reportTypes = {
    'OBSERVATION': 'Something I saw or heard',
    'INCIDENT': 'An event happening now',
    'ANNOUNCEMENT': 'An official or community notice',
    'REQUEST': 'A question for the community',
  };

  static const _localKey = 'oi_composer_draft';
  static const _recentKey = 'oi_composer_geo_recent';

  final _descController = TextEditingController();
  final _titleController = TextEditingController();
  final _addressController = TextEditingController();
  final _geoSearchController = TextEditingController();
  int _step = 0;
  bool _submitting = false;

  // Draft identity + autosave
  String? _draftId;
  Timer? _saveTimer;
  Timer? _suggestTimer;
  Timer? _geoTimer;
  String _saveLabel = '';
  List<String> _publishFailures = [];
  String? _publishedRef;
  String? _publishedId;
  OutboxItem? _queued; // offline — saved on device, waiting to send

  // Selections (ids) + display names
  String _reportType = 'OBSERVATION';
  bool _anonymous = false;
  _Geo? _country, _area, _locality, _landmark;
  String? _categoryId, _subcategoryId;
  String _categoryLabel = '';
  DateTime? _eventAt;
  final _lng = TextEditingController();
  final _lat = TextEditingController();
  bool _precise = false;

  final List<_MediaItem> _media = [];

  // Remote option lists
  List<_Geo> _countries = [], _areas = [], _localities = [], _landmarks = [];
  List<Map<String, dynamic>> _categories = [];

  // Geo search + recents + suggestions
  List<_GeoHit> _geoHits = [];
  bool _geoSearching = false;
  bool _geoFailed = false;
  List<_GeoHit> _recentGeo = [];
  final _suggestions = _Suggestions();
  final Set<String> _dismissed = {};

  @override
  void initState() {
    super.initState();
    UserPrefs.instance.markExplored('report');
    _loadCountries();
    _loadCategories();
    _loadRecents();
    _restoreLocal();
    _descController.addListener(_scheduleSave);
    _descController.addListener(_scheduleSuggest);
    _titleController.addListener(_scheduleSave);
  }

  @override
  void dispose() {
    _saveTimer?.cancel();
    _suggestTimer?.cancel();
    _geoTimer?.cancel();
    _descController.dispose();
    _titleController.dispose();
    _addressController.dispose();
    _geoSearchController.dispose();
    _lng.dispose();
    _lat.dispose();
    super.dispose();
  }

  // ---------------- data loading ------------------------------------------
  Future<void> _loadCountries() async {
    final r = await AuthState.instance.call('GET', '/v1/geography/countries', auth: false);
    if (!mounted || !r.ok) return;
    setState(() => _countries = [
      for (final c in (r.data as List? ?? []))
        _Geo(c['id'] as String, c['name'] as String),
    ]);
  }

  Future<void> _loadCategories() async {
    final r = await AuthState.instance.call('GET', '/v1/categories', auth: false);
    if (!mounted || !r.ok) return;
    setState(() => _categories = List<Map<String, dynamic>>.from(r.data as List? ?? []));
  }

  Future<void> _loadAreas(String countryId) async {
    final r = await AuthState.instance
        .call('GET', '/v1/geography/countries/$countryId/admin-areas', auth: false);
    if (!mounted || !r.ok) return;
    setState(() => _areas = [
      for (final a in (r.data?['items'] as List? ?? []))
        _Geo(a['id'] as String, a['name'] as String),
    ]);
  }

  Future<void> _loadLocalities(String areaId) async {
    final r = await AuthState.instance
        .call('GET', '/v1/geography/admin-areas/$areaId/localities', auth: false);
    if (!mounted || !r.ok) return;
    setState(() => _localities = [
      for (final l in (r.data?['items'] as List? ?? []))
        _Geo(l['id'] as String, l['name'] as String),
    ]);
  }

  Future<void> _loadLandmarks(String localityId) async {
    final r = await AuthState.instance
        .call('GET', '/v1/geography/localities/$localityId/landmarks', auth: false);
    if (!mounted || !r.ok) return;
    setState(() => _landmarks = [
      for (final l in (r.data as List? ?? []))
        _Geo(l['id'] as String, l['name'] as String),
    ]);
  }

  // ---------------- local draft mirror -------------------------------------
  Future<void> _mirrorLocal() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_localKey, jsonEncode({
        'draftId': _draftId,
        'step': _step,
        'title': _titleController.text,
        'description': _descController.text,
        'address': _addressController.text,
        'reportType': _reportType,
        'anonymous': _anonymous,
        'categoryId': _categoryId,
        'subcategoryId': _subcategoryId,
        'categoryLabel': _categoryLabel,
        'country': _country == null ? null : {'id': _country!.id, 'name': _country!.name},
        'area': _area == null ? null : {'id': _area!.id, 'name': _area!.name},
        'locality': _locality == null ? null : {'id': _locality!.id, 'name': _locality!.name},
        'landmark': _landmark == null ? null : {'id': _landmark!.id, 'name': _landmark!.name},
        'precise': _precise,
        'lng': _lng.text,
        'lat': _lat.text,
        'eventAt': _eventAt?.toIso8601String(),
        'ts': DateTime.now().millisecondsSinceEpoch,
      }));
    } catch (_) {/* noop */}
  }

  Future<void> _restoreLocal() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_localKey);
      if (raw == null) return;
      final d = jsonDecode(raw) as Map<String, dynamic>;
      final desc = d['description'] as String? ?? '';
      final title = d['title'] as String? ?? '';
      if (desc.trim().isEmpty && title.trim().isEmpty) return;
      _draftId = d['draftId'] as String?;
      _step = (d['step'] as num? ?? 0).toInt().clamp(0, _steps.length - 2);
      _titleController.text = title;
      _descController.text = desc;
      _addressController.text = d['address'] as String? ?? '';
      _reportType = d['reportType'] as String? ?? 'OBSERVATION';
      _anonymous = d['anonymous'] as bool? ?? false;
      _categoryId = d['categoryId'] as String?;
      _subcategoryId = d['subcategoryId'] as String?;
      _categoryLabel = d['categoryLabel'] as String? ?? '';
      _precise = d['precise'] as bool? ?? false;
      _lng.text = d['lng'] as String? ?? '';
      _lat.text = d['lat'] as String? ?? '';
      _eventAt = d['eventAt'] != null ? DateTime.tryParse(d['eventAt'] as String) : null;
      _Geo? geo(dynamic v) =>
          v == null ? null : _Geo(v['id'] as String, v['name'] as String);
      _country = geo(d['country']);
      _area = geo(d['area']);
      _locality = geo(d['locality']);
      _landmark = geo(d['landmark']);
      if (_country != null) _loadAreas(_country!.id);
      if (_area != null) _loadLocalities(_area!.id);
      if (_locality != null) _loadLandmarks(_locality!.id);
      setState(() => _saveLabel = 'Draft restored');
    } catch (_) {/* noop */}
  }

  Future<void> _clearLocal() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_localKey);
    } catch (_) {/* noop */}
  }

  // ---------------- autosave -----------------------------------------------
  Map<String, dynamic> _draftBody() => {
        'reportType': _reportType,
        if (_titleController.text.trim().isNotEmpty) 'title': _titleController.text.trim(),
        if (_descController.text.trim().isNotEmpty) 'description': _descController.text,
        if (_country != null) 'countryId': _country!.id,
        if (_area != null) 'adminAreaId': _area!.id,
        if (_locality != null) 'localityId': _locality!.id,
        if (_landmark != null) 'landmarkId': _landmark!.id,
        if (_addressController.text.trim().isNotEmpty) 'addressText': _addressController.text.trim(),
        if (_categoryId != null) 'categoryId': _categoryId,
        if (_subcategoryId != null) 'subcategoryId': _subcategoryId,
        if (_eventAt != null) 'eventAt': _eventAt!.toUtc().toIso8601String(),
        if (double.tryParse(_lng.text) != null && double.tryParse(_lat.text) != null) ...{
          'lng': double.parse(_lng.text),
          'lat': double.parse(_lat.text),
        },
        'anonymousDisplay': _anonymous,
      };

  void _scheduleSave() {
    _saveTimer?.cancel();
    _saveTimer = Timer(const Duration(milliseconds: 900), () {
      unawaited(_persist());
      unawaited(_mirrorLocal());
    });
  }

  Future<ApiResult?> _persist() async {
    if (_descController.text.trim().isEmpty && _titleController.text.trim().isEmpty) return null;
    setState(() => _saveLabel = 'Saving…');
    final res = _draftId == null
        ? await AuthState.instance.call('POST', '/v1/intel/drafts', body: _draftBody())
        : await AuthState.instance.call('PATCH', '/v1/intel/$_draftId', body: _draftBody());
    if (!mounted) return res;
    if (res.ok) {
      _draftId ??= res.data?['id'] as String?;
      setState(() => _saveLabel = 'Draft saved');
      unawaited(_mirrorLocal());
    } else {
      setState(() => _saveLabel = 'Save failed — will retry');
    }
    return res;
  }

  // ---------------- AI compose suggestions ----------------------------------
  void _scheduleSuggest() {
    _suggestTimer?.cancel();
    _suggestTimer = Timer(const Duration(milliseconds: 800), _fetchSuggestions);
  }

  Future<void> _fetchSuggestions() async {
    final text = _descController.text.trim();
    if (text.length < 24) return;
    final r = await AuthState.instance.call('POST', '/v1/ai/compose-suggestions', body: {
      'text': text,
      if (_titleController.text.trim().isNotEmpty) 'title': _titleController.text.trim(),
      if (_country != null) 'countryId': _country!.id,
      if (_area != null) 'adminAreaId': _area!.id,
    });
    if (!mounted || !r.ok) return;
    final c = r.data?['classification'] as Map<String, dynamic>?;
    setState(() {
      _suggestions.category = c?['category'] as Map<String, dynamic>?;
      _suggestions.subcategories =
          List<Map<String, dynamic>>.from(c?['subcategories'] as List? ?? []);
      _suggestions.confidence = (c?['confidence'] as num? ?? 0).toDouble();
      _suggestions.title = r.data?['titleSuggestion'] as String?;
      _suggestions.incidents =
          List<Map<String, dynamic>>.from(r.data?['relatedIncidents'] as List? ?? []);
    });
  }

  // ---------------- geo search + recents ------------------------------------
  Future<void> _loadRecents() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_recentKey);
      if (raw == null) return;
      setState(() => _recentGeo = [
        for (final j in jsonDecode(raw) as List)
          _GeoHit.fromJson(j as Map<String, dynamic>),
      ]);
    } catch (_) {/* noop */}
  }

  int _geoSeq = 0;

  void _scheduleGeoSearch(String q) {
    _geoTimer?.cancel();
    final seq = ++_geoSeq;
    _geoTimer = Timer(const Duration(milliseconds: 350), () async {
      if (q.trim().length < 2) {
        if (mounted) setState(() { _geoHits = []; _geoSearching = false; _geoFailed = false; });
        return;
      }
      if (mounted) setState(() { _geoSearching = true; _geoFailed = false; });
      final r = await AuthState.instance.call(
          'GET', '/v1/geography/search?q=${Uri.encodeComponent(q.trim())}', auth: false);
      if (!mounted || seq != _geoSeq) return;
      if (!r.ok) {
        setState(() { _geoSearching = false; _geoFailed = true; _geoHits = []; });
        return;
      }
      setState(() {
        _geoSearching = false;
        _geoFailed = false;
        _geoHits = [
          for (final j in (r.data as List? ?? []))
            _GeoHit.fromJson(j as Map<String, dynamic>),
        ];
      });
    });
  }

  Future<void> _applyGeoHit(_GeoHit hit) async {
    OiHaptics.select();
    setState(() {
      _geoSearchController.clear();
      _geoHits = [];
      switch (hit.type) {
        case 'COUNTRY':
          _country = _Geo(hit.id, hit.name);
          _area = _locality = _landmark = null;
          _areas = _localities = _landmarks = [];
          _loadAreas(hit.id);
        case 'ADMIN_AREA':
          _area = _Geo(hit.id, hit.name);
          _locality = _landmark = null;
          _localities = _landmarks = [];
          _loadLocalities(hit.id);
        case 'LOCALITY':
          _locality = _Geo(hit.id, hit.name);
          _landmark = null;
          _landmarks = [];
          _loadLandmarks(hit.id);
        case 'LANDMARK':
          _landmark = _Geo(hit.id, hit.name);
      }
    });
    // Recents — most recent first, deduped, capped at 6.
    _recentGeo = [
      hit,
      ..._recentGeo.where((r) => !(r.id == hit.id && r.type == hit.type)),
    ].take(6).toList();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_recentKey, jsonEncode(_recentGeo.map((r) => r.toJson()).toList()));
    } catch (_) {/* noop */}
    _scheduleSave();
  }

  // ---------------- media ----------------------------------------------------
  Future<void> _attach() async {
    final picked = await FilePicker.pickFiles(
      type: FileType.media,
      withData: true,
      allowMultiple: true,
    );
    if (picked == null) return;
    for (final f in picked.files) {
      unawaited(_uploadOne(f));
    }
  }

  Future<void> _uploadOne(PlatformFile f) async {
    final item = _MediaItem(f.name)..file = f;
    setState(() => _media.add(item));
    final mime = _mimeOf(f);
    if (mime == null || f.bytes == null) {
      return setState(() {
        item.status = 'failed';
        item.error = 'Unsupported file';
      });
    }
    final kind = mime.startsWith('image/')
        ? 'IMAGE'
        : mime.startsWith('video/')
            ? 'VIDEO'
            : 'AUDIO';

    // Draft must exist before media can attach.
    if (_draftId == null) {
      final res = await AuthState.instance.call('POST', '/v1/intel/drafts',
          body: {'description': _descController.text.isEmpty ? '(draft)' : _descController.text});
      if (!res.ok) {
        return setState(() {
          item.status = 'failed';
          item.error = res.error ?? 'Draft create failed';
        });
      }
      _draftId = res.data?['id'] as String?;
    }

    final sign = await AuthState.instance.call(
      'POST', '/v1/intel/$_draftId/media/sign',
      body: {'kind': kind, 'contentType': mime, 'byteSize': f.size},
    );
    if (!sign.ok) {
      return setState(() {
        item.status = 'failed';
        item.error = sign.error;
      });
    }
    item.mediaId = sign.data?['mediaId'] as String?;
    setState(() => item.status = 'uploading');
    final put = await http.put(
      Uri.parse(sign.data?['url'] as String),
      headers: Map<String, String>.from(sign.data?['headers'] as Map? ?? {}),
      body: f.bytes,
    );
    if (put.statusCode >= 400) {
      return setState(() {
        item.status = 'failed';
        item.error = 'Upload failed (${put.statusCode})';
      });
    }
    setState(() => item.status = 'processing');
    final done = await AuthState.instance
        .call('POST', '/v1/intel/$_draftId/media/${item.mediaId}/complete');
    setState(() {
      item.status = done.ok ? 'ready' : 'failed';
      item.error = done.ok ? null : done.error;
    });
  }

  String? _mimeOf(PlatformFile f) {
    final ext = f.extension?.toLowerCase();
    const byExt = {
      'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png',
      'webp': 'image/webp', 'gif': 'image/gif', 'heic': 'image/heic',
      'mp4': 'video/mp4', 'mov': 'video/quicktime', 'webm': 'video/webm',
      'mp3': 'audio/mpeg', 'm4a': 'audio/mp4', 'aac': 'audio/aac',
      'ogg': 'audio/ogg', 'wav': 'audio/wav',
    };
    return byExt[ext];
  }

  // ---------------- navigation -----------------------------------------------
  bool get _canNext => switch (_step) {
        0 => _descController.text.trim().length >= 20,
        1 => _country != null ||
            _area != null ||
            _locality != null ||
            _landmark != null,
        2 => _categoryId != null,
        _ => true,
      };

  void _next() {
    unawaited(_persist());
    if (_step == _steps.length - 2) {
      _submit();
    } else {
      setState(() => _step++);
      unawaited(_mirrorLocal());
    }
  }

  void _back() => setState(() => _step = _step == 0 ? 0 : _step - 1);

  Future<void> _submit() async {
    OiHaptics.warning();
    setState(() {
      _submitting = true;
      _publishFailures = [];
    });
    final pres = await _persist();
    if (_draftId == null) {
      if (pres == null || pres.status == 0) {
        await _queueOffline();
        return;
      }
      setState(() {
        _submitting = false;
        _publishFailures = ['Draft could not be saved — check your connection'];
      });
      return;
    }
    final res = await AuthState.instance
        .call('POST', '/v1/intel/$_draftId/publish', retry: true);
    if (!mounted) return;
    setState(() => _submitting = false);
    if (!res.ok && res.status == 0) {
      await _queueOffline();
      return;
    }
    if (res.ok) {
      // Backend confirmed — clear recovery state so nothing re-submits.
      _publishedRef = res.data?['publicRef'] as String?;
      _publishedId = res.data?['id'] as String?;
      await _clearLocal();
      OiHaptics.success();
      setState(() => _step = _steps.length - 1);
    } else {
      final msg = res.error ?? 'Publication failed';
      setState(() => _publishFailures = [
        Plain.friendlyError(msg, fallback: "Couldn't publish — your draft is safe. Try again."),
      ]);
    }
  }

  /// Offline publish — queue locally. Honest state: "waiting to send",
  /// never "published" until the backend confirms during a flush.
  Future<void> _queueOffline() async {
    final item = await Outbox.instance.enqueue(_draftBody(), [
      for (final m in _media)
        if (m.file?.bytes != null) (name: m.name, bytes: m.file!.bytes!),
    ]);
    await _clearLocal();
    if (!mounted) return;
    OiHaptics.select();
    setState(() {
      _submitting = false;
      _queued = item;
      _step = _steps.length - 1;
    });
  }

  Future<bool> _confirmExit() async {
    if (_descController.text.isEmpty && _country == null) return true;
    final discard = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Leave composer?'),
        content: const Text('Your draft is saved on this device — you can resume it later.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep editing')),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text('Leave', style: TextStyle(color: Theme.of(ctx).colorScheme.error)),
          ),
        ],
      ),
    );
    return discard ?? false;
  }

  String get _geoSummary => [
        _landmark?.name, _locality?.name, _area?.name, _country?.name,
      ].whereType<String>().join(' · ');

  // ---------------- suggestion chips ------------------------------------------
  Widget _suggestChip({
    required String id,
    required String tag,
    required String label,
    required VoidCallback onApply,
  }) {
    if (_dismissed.contains(id)) return const SizedBox.shrink();
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.s4),
      child: Material(
        color: scheme.secondary.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
        child: InkWell(
          onTap: onApply,
          borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: AppSpacing.s4, vertical: AppSpacing.s3),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
              border: Border.all(
                color: scheme.secondary.withValues(alpha: 0.5),
                style: BorderStyle.solid,
              ),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(tag.toUpperCase(),
                          style: AppTypography.caption.copyWith(
                            color: scheme.secondary,
                            fontWeight: FontWeight.w700,
                            letterSpacing: 0.6,
                          )),
                      const SizedBox(height: 2),
                      Text(label, style: AppTypography.bodySmall),
                    ],
                  ),
                ),
                IconButton(
                  visualDensity: VisualDensity.compact,
                  icon: const Icon(Icons.close, size: 16),
                  onPressed: () => setState(() => _dismissed.add(id)),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  // ---------------- build -----------------------------------------------------
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        if (_step > 0 && _step < _steps.length - 1) {
          _back();
        } else if (await _confirmExit() && context.mounted) {
          context.pop();
        }
      },
      child: ScreenScaffold(
        title: 'Report — ${_steps[_step]}',
        actions: [
          if (_saveLabel.isNotEmpty)
            Center(
              child: Padding(
                padding: const EdgeInsets.only(right: AppSpacing.s3),
                child: Text(_saveLabel, style: AppTypography.caption),
              ),
            ),
          IconButton(
            icon: const Icon(Icons.close),
            tooltip: 'Close composer',
            onPressed: () async {
              if (await _confirmExit() && context.mounted) context.pop();
            },
          ),
        ],
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(AppSpacing.s5, 0, AppSpacing.s5, AppSpacing.s4),
              child: Row(
                children: [
                  for (var i = 0; i < _steps.length - 1; i++)
                    Expanded(
                      child: AnimatedContainer(
                        duration: OiMotion.of(context, AppMotion.fast),
                        height: 3,
                        margin: EdgeInsets.only(right: i < _steps.length - 2 ? 4 : 0),
                        decoration: BoxDecoration(
                          color: i <= _step ? scheme.primary : scheme.outline.withValues(alpha: 0.4),
                          borderRadius: BorderRadius.circular(2),
                        ),
                      ),
                    ),
                ],
              ),
            ),
            Expanded(child: _buildStep()),
            _footer(scheme),
          ],
        ),
      ),
    );
  }

  Widget _buildStep() {
    final scheme = Theme.of(context).colorScheme;
    switch (_step) {
      case 0: // Describe
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            Text("What's happening?", style: AppTypography.titleScreen),
            const SizedBox(height: AppSpacing.s2),
            Text(
              'Facts only — what you saw, heard, or can verify.',
              style: AppTypography.bodySmall.copyWith(color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: AppSpacing.s5),
            TextField(
              controller: _descController,
              maxLines: 6,
              maxLength: 2000,
              autofocus: true,
              onChanged: (_) => setState(() {}),
              decoration: const InputDecoration(
                hintText: 'Describe what happened…',
                alignLabelWithHint: true,
              ),
            ),
            if (_suggestions.title != null)
              _suggestChip(
                id: 'title',
                tag: 'Suggested headline',
                label: _suggestions.title!,
                onApply: () {
                  _titleController.text = _suggestions.title!;
                  setState(() => _dismissed.add('title'));
                },
              ),
            TextField(
              controller: _titleController,
              maxLength: 200,
              decoration: const InputDecoration(hintText: 'Headline (optional)'),
            ),
            const SizedBox(height: AppSpacing.s4),
            Text('This report is…', style: AppTypography.meta),
            const SizedBox(height: AppSpacing.s3),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final e in _reportTypes.entries)
                  ChoiceChip(
                    label: Text(e.value),
                    selected: _reportType == e.key,
                    onSelected: (_) {
                      OiHaptics.select();
                      setState(() {
                        _reportType = e.key;
                        _scheduleSave();
                      });
                    },
                  ),
              ],
            ),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Report anonymously'),
              subtitle: const Text('Your identity stays hidden from the public.'),
              value: _anonymous,
              onChanged: (v) => setState(() {
                _anonymous = v;
                _scheduleSave();
              }),
            ),
          ],
        );

      case 1: // Where
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            Text('Where did it happen?', style: AppTypography.titleSection),
            if (_geoSummary.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.s3),
              Text(
                _geoSummary.toUpperCase(),
                style: AppTypography.caption.copyWith(
                  color: scheme.primary,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.5,
                ),
              ),
            ],
            const SizedBox(height: AppSpacing.s4),
            TextField(
              controller: _geoSearchController,
              decoration: const InputDecoration(
                hintText: 'Search a place — country, state, city, landmark…',
                prefixIcon: Icon(Icons.search),
              ),
              onChanged: _scheduleGeoSearch,
            ),
            // Suggestion states — searching / empty / failure read plainly
            // instead of silently showing nothing under the field.
            if (_geoSearching)
              const ListTile(
                contentPadding: EdgeInsets.zero,
                leading: SizedBox(
                  width: 18, height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
                title: Text('Searching places…'),
              )
            else if (_geoFailed)
              const ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(Icons.wifi_off_outlined, size: 18),
                title: Text("Couldn't search — check your connection and try again"),
              )
            else if (_geoHits.isEmpty && _geoSearchController.text.trim().length >= 2)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.place_outlined, size: 18),
                title: Text('No places match "${_geoSearchController.text.trim()}" — check the spelling'),
              ),
            for (final h in _geoHits.take(6))
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.place_outlined, size: 18),
                title: Text(h.name, style: AppTypography.body.copyWith(fontWeight: FontWeight.w600)),
                subtitle: h.path.isNotEmpty ? Text(h.path.join(' · ')) : null,
                trailing: Text(
                  _geoKindLabel(h.type),
                  style: AppTypography.meta.copyWith(color: scheme.onSurfaceVariant),
                ),
                onTap: () => _applyGeoHit(h),
              ),
            if (_geoSearchController.text.isEmpty && _recentGeo.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.s4),
              Text('Recent', style: AppTypography.meta),
              const SizedBox(height: AppSpacing.s3),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final h in _recentGeo)
                    ActionChip(
                      avatar: const Icon(Icons.place_outlined, size: 16),
                      label: Text(h.name),
                      onPressed: () => _applyGeoHit(h),
                    ),
                ],
              ),
            ],
            const SizedBox(height: AppSpacing.s5),
            Text('Or browse', style: AppTypography.meta),
            const SizedBox(height: AppSpacing.s3),
            DropdownButtonFormField<String>(
              value: _country?.id,
              decoration: const InputDecoration(labelText: 'Country'),
              items: [
                for (final c in _countries)
                  DropdownMenuItem(value: c.id, child: Text(c.name)),
              ],
              onChanged: (v) => setState(() {
                _country = _countries.firstWhere((c) => c.id == v);
                _area = _locality = _landmark = null;
                _areas = _localities = _landmarks = [];
                if (v != null) _loadAreas(v);
                _scheduleSave();
              }),
            ),
            const SizedBox(height: AppSpacing.s4),
            DropdownButtonFormField<String>(
              value: _area?.id,
              decoration: const InputDecoration(labelText: 'State or region'),
              items: [
                for (final a in _areas) DropdownMenuItem(value: a.id, child: Text(a.name)),
              ],
              onChanged: (v) => setState(() {
                _area = _areas.firstWhere((a) => a.id == v);
                _locality = _landmark = null;
                _localities = _landmarks = [];
                if (v != null) _loadLocalities(v);
                _scheduleSave();
              }),
            ),
            const SizedBox(height: AppSpacing.s4),
            DropdownButtonFormField<String>(
              value: _locality?.id,
              decoration: const InputDecoration(labelText: 'City or locality'),
              items: [
                for (final l in _localities) DropdownMenuItem(value: l.id, child: Text(l.name)),
              ],
              onChanged: (v) => setState(() {
                _locality = _localities.firstWhere((l) => l.id == v);
                _landmark = null;
                if (v != null) _loadLandmarks(v);
                _scheduleSave();
              }),
            ),
            if (_landmarks.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.s4),
              DropdownButtonFormField<String>(
                value: _landmark?.id,
                decoration: const InputDecoration(labelText: 'Landmark (optional)'),
                items: [
                  for (final l in _landmarks) DropdownMenuItem(value: l.id, child: Text(l.name)),
                ],
                onChanged: (v) => setState(() {
                  _landmark = _landmarks.firstWhere((l) => l.id == v);
                  _scheduleSave();
                }),
              ),
            ],
            const SizedBox(height: AppSpacing.s5),
            Text('How precise should the location be?', style: AppTypography.meta),
            const SizedBox(height: AppSpacing.s3),
            Wrap(
              spacing: 8,
              children: [
                ChoiceChip(
                  label: const Text('The area is enough'),
                  selected: !_precise,
                  onSelected: (_) {
                    OiHaptics.select();
                    setState(() => _precise = false);
                  },
                ),
                ChoiceChip(
                  label: const Text('I can give an exact spot'),
                  selected: _precise,
                  onSelected: (_) {
                    OiHaptics.select();
                    setState(() => _precise = true);
                  },
                ),
              ],
            ),
            if (_precise) ...[
              const SizedBox(height: AppSpacing.s4),
              TextField(
                controller: _addressController,
                maxLength: 300,
                decoration: const InputDecoration(
                  labelText: 'Street or address (optional — stays restricted)',
                ),
                onChanged: (_) => _scheduleSave(),
              ),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _lng,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(labelText: 'Longitude (optional)'),
                      onChanged: (_) => _scheduleSave(),
                    ),
                  ),
                  const SizedBox(width: AppSpacing.s4),
                  Expanded(
                    child: TextField(
                      controller: _lat,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(labelText: 'Latitude (optional)'),
                      onChanged: (_) => _scheduleSave(),
                    ),
                  ),
                ],
              ),
            ],
            const SizedBox(height: AppSpacing.s4),
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('When did this happen?'),
              subtitle: Text(_eventAt?.toLocal().toString().substring(0, 16) ?? 'Not set — tap to choose'),
              trailing: const Icon(Icons.schedule),
              onTap: () async {
                final d = await showDatePicker(
                  context: context,
                  firstDate: DateTime.now().subtract(const Duration(days: 365)),
                  lastDate: DateTime.now().add(const Duration(days: 1)),
                  initialDate: _eventAt ?? DateTime.now(),
                );
                if (d != null) {
                  setState(() {
                    _eventAt = d;
                    _scheduleSave();
                  });
                }
              },
            ),
          ],
        );

      case 2: // Category
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            Text('What does it concern?', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s4),
            if (_suggestions.category != null)
              _suggestChip(
                id: 'category',
                tag: 'AI suggestion · ${(_suggestions.confidence * 100).round()}%',
                label: '${_suggestions.category!['label']}'
                    '${_suggestions.subcategories.isNotEmpty ? ' → ${_suggestions.subcategories.first['label']}' : ''}',
                onApply: () {
                  OiHaptics.select();
                  setState(() {
                    _categoryId = _suggestions.category!['id'] as String;
                    _categoryLabel = _suggestions.category!['label'] as String;
                    _subcategoryId =
                        _suggestions.subcategories.isNotEmpty ? _suggestions.subcategories.first['id'] as String : null;
                    _dismissed.add('category');
                    _scheduleSave();
                  });
                },
              ),
            for (final c in _categories) ...[
              RadioListTile<String>(
                contentPadding: EdgeInsets.zero,
                title: Text(c['label'] as String),
                value: c['id'] as String,
                groupValue: _categoryId,
                onChanged: (v) => setState(() {
                  _categoryId = v;
                  _categoryLabel = c['label'] as String;
                  _subcategoryId = null;
                  _scheduleSave();
                }),
              ),
              if (_categoryId == c['id'])
                Padding(
                  padding: const EdgeInsets.only(left: AppSpacing.s6, bottom: AppSpacing.s3),
                  child: Wrap(
                    spacing: 8,
                    children: [
                      for (final s in (c['subcategories'] as List? ?? []))
                        ChoiceChip(
                          label: Text((s as Map)['label'] as String),
                          selected: _subcategoryId == s['id'],
                          onSelected: (_) => setState(() {
                            _subcategoryId = s['id'] as String;
                            _scheduleSave();
                          }),
                        ),
                    ],
                  ),
                ),
            ],
          ],
        );

      case 3: // Media
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            Text('Got photos or video?', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s3),
            Text(
              'Add a photo or video to support your report. Files upload '
              'directly to storage and are verified server-side — originals '
              'are preserved.',
              style: AppTypography.bodySmall.copyWith(color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: AppSpacing.s5),
            for (final m in _media)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(m.status == 'failed'
                    ? Icons.error_outline
                    : m.status == 'ready'
                        ? Icons.check_circle_outline
                        : Icons.hourglass_top),
                title: Text(m.name, maxLines: 1, overflow: TextOverflow.ellipsis),
                subtitle: Text(m.error ?? m.status),
                trailing: IconButton(
                  icon: const Icon(Icons.close),
                  onPressed: () => setState(() => _media.remove(m)),
                ),
              ),
            OutlinedButton.icon(
              onPressed: _attach,
              icon: const Icon(Icons.add_a_photo_outlined),
              label: const Text('Add a photo or video'),
            ),
          ],
        );

      case 4: // Review
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            Text('Ready to publish?', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s4),
            if (_suggestions.incidents.isNotEmpty && !_dismissed.contains('incidents'))
              Padding(
                padding: const EdgeInsets.only(bottom: AppSpacing.s4),
                child: Material(
                  color: scheme.secondary.withValues(alpha: 0.08),
                  borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
                  child: Padding(
                    padding: const EdgeInsets.all(AppSpacing.s4),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text('POSSIBLY PART OF AN ONGOING SITUATION',
                                  style: AppTypography.caption.copyWith(
                                    color: scheme.secondary,
                                    fontWeight: FontWeight.w700,
                                    letterSpacing: 0.6,
                                  )),
                            ),
                            IconButton(
                              visualDensity: VisualDensity.compact,
                              icon: const Icon(Icons.close, size: 16),
                              onPressed: () => setState(() => _dismissed.add('incidents')),
                            ),
                          ],
                        ),
                        for (final i in _suggestions.incidents)
                          Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: Text(
                              '${i['country']?['iso2'] != null ? '${flagEmoji(i['country']['iso2'] as String)} ' : ''}'
                              '${i['title']} · ${i['publicRef']} · ${(i['_count']?['reports'] ?? 0)} reports',
                              style: AppTypography.caption,
                            ),
                          ),
                        const SizedBox(height: 4),
                        Text(
                          'Publishing still works — reviewers may link your report to one of these.',
                          style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            IntelCard(
              locationHeader: LocationHeader(
                countryCode: (_country?.name ?? 'UN').substring(0, 2).toUpperCase(),
                country: _country?.name.toUpperCase() ?? 'UNKNOWN',
                region: [_area?.name, _locality?.name].whereType<String>().join(' · '),
                categoryLabel: _categoryLabel,
                categoryKey: 'general',
              ),
              author: _anonymous ? 'Anonymous' : '@${AuthState.instance.me?['handle'] ?? 'you'}',
              relativeTime: 'now',
              description: _descController.text.isEmpty ? '(no description)' : _descController.text,
              stats:
                  '$_reportType · ${_media.where((m) => m.status == 'ready').length} media',
            ),
            const SizedBox(height: AppSpacing.s4),
            for (final f in _publishFailures)
              Text('✗ $f', style: AppTypography.caption.copyWith(color: scheme.error)),
            Text(
              'Publishing starts verification — the community and our checks '
              'corroborate your report. False reports hurt your standing.',
              style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant),
            ),
          ],
        );

      default: // Done — published only after backend confirmation
        if (_queued != null) {
          return ListenableBuilder(
            listenable: Outbox.instance,
            builder: (context, _) {
              OutboxItem? live;
              for (final i in Outbox.instance.items) {
                if (i.id == _queued!.id) { live = i; break; }
              }
              if (live?.status == 'published') {
                _publishedRef = live!.publicRef;
                _queued = null;
                // Rebuild into the published panel next frame.
                WidgetsBinding.instance
                    .addPostFrameCallback((_) => mounted ? setState(() {}) : null);
              }
              final status = live?.status ?? _queued!.status;
              return Center(
                child: Padding(
                  padding: const EdgeInsets.all(AppSpacing.s8),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.download_done, size: 56, color: Color(0xFF54D6C8)),
                      const SizedBox(height: AppSpacing.s5),
                      Text(
                        status == 'failed'
                            ? 'Saved — needs attention'
                            : 'Saved on this device',
                        style: AppTypography.titleScreen,
                        textAlign: TextAlign.center,
                      ),
                      const SizedBox(height: AppSpacing.s3),
                      Text(
                        status == 'failed'
                            ? 'Couldn’t send — you can retry when you’re back online.'
                            : status == 'uploading'
                                ? 'Uploading your report now…'
                                : 'Your report is saved and waiting to send. '
                                    'It will publish automatically when you’re back online.',
                        textAlign: TextAlign.center,
                        style: AppTypography.bodySmall
                            .copyWith(color: scheme.onSurfaceVariant),
                      ),
                      if (_queued!.mediaNames.isNotEmpty) ...[
                        const SizedBox(height: AppSpacing.s3),
                        Text(
                          '${_queued!.mediaNames.length} attachment(s) queued',
                          style: AppTypography.caption,
                        ),
                      ],
                      const SizedBox(height: AppSpacing.s6),
                      OutlinedButton(
                        onPressed: () => context.pop(),
                        child: const Text('Back to feed'),
                      ),
                    ],
                  ),
                ),
              );
            },
          );
        }
        return Center(
          child: Padding(
            padding: const EdgeInsets.all(AppSpacing.s8),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                OiSuccessPop(
                  trigger: true,
                  child: Icon(Icons.check_circle_outline,
                      size: 64, color: context.verificationColors['verified']),
                ),
                const SizedBox(height: AppSpacing.s5),
                Text('Good find. Your report is now published.',
                    style: AppTypography.titleScreen, textAlign: TextAlign.center),
                const SizedBox(height: AppSpacing.s3),
                Text(
                  _publishedRef ?? '',
                  style: AppTypography.titleSection.copyWith(color: scheme.primary),
                ),
                const SizedBox(height: AppSpacing.s3),
                Text(
                  'Your report is live and unverified — independent '
                  'confirmations will update its status.',
                  textAlign: TextAlign.center,
                  style: AppTypography.bodySmall.copyWith(color: scheme.onSurfaceVariant),
                ),
                const SizedBox(height: AppSpacing.s6),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    if (_publishedId != null)
                      ElevatedButton(
                        onPressed: () => context.push('/intel/$_publishedId'),
                        child: const Text('View report'),
                      ),
                    const SizedBox(width: AppSpacing.s4),
                    OutlinedButton(
                      onPressed: () => context.pop(),
                      child: const Text('Back to feed'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        );
    }
  }

  Widget _footer(ColorScheme scheme) {
    if (_step == _steps.length - 1) return const SizedBox.shrink();
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.s5),
        child: Row(
          children: [
            if (_step > 0)
              TextButton(onPressed: _submitting ? null : _back, child: const Text('Back')),
            const Spacer(),
            ElevatedButton.icon(
              onPressed: _canNext && !_submitting ? _next : null,
              icon: _submitting
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : Icon(_step == _steps.length - 2 ? Icons.publish : Icons.arrow_forward, size: 18),
              label: Text(_step == _steps.length - 2 ? 'Publish report' : 'Continue'),
            ),
          ],
        ),
      ),
    );
  }
}
