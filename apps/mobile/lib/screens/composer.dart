import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;

import '../app/api.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/theme.dart';
import '../design_system/tokens.dart';

/// Intel composer — 8-step report wizard wired to the live API.
///
/// Steps: description → country → admin area → category → evidence →
/// location confirm → review → success. Drafts autosave server-side
/// (POST /v1/intel/drafts → PATCH) so nothing is lost on crash or exit.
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

class _MediaItem {
  _MediaItem(this.name);
  final String name;
  String? mediaId;
  String status = 'signing'; // signing|uploading|processing|ready|failed
  String? error;
}

class _ReportComposerScreenState extends State<ReportComposerScreen> {
  static const _steps = [
    'Describe', 'Country', 'Area', 'Category', 'Evidence', 'Location', 'Review', 'Done',
  ];

  static const _reportTypes = {
    'OBSERVATION': 'Observation',
    'INCIDENT': 'Incident',
    'ANNOUNCEMENT': 'Announcement',
    'INTELLIGENCE': 'Intelligence',
    'REQUEST': 'Request',
  };

  final _descController = TextEditingController();
  final _titleController = TextEditingController();
  final _addressController = TextEditingController();
  int _step = 0;
  bool _submitting = false;

  // Draft identity + autosave
  String? _draftId;
  Timer? _saveTimer;
  String _saveLabel = '';
  List<String> _publishFailures = [];
  String? _publishedRef;

  // Selections (ids) + display names
  String _reportType = 'OBSERVATION';
  bool _anonymous = false;
  _Geo? _country, _area, _locality, _landmark;
  String? _categoryId, _subcategoryId;
  String _categoryLabel = '';
  DateTime? _eventAt;
  final _lng = TextEditingController();
  final _lat = TextEditingController();

  final List<_MediaItem> _media = [];

  // Remote option lists
  List<_Geo> _countries = [], _areas = [], _localities = [], _landmarks = [];
  List<Map<String, dynamic>> _categories = [];

  @override
  void initState() {
    super.initState();
    _loadCountries();
    _loadCategories();
    _descController.addListener(_scheduleSave);
    _titleController.addListener(_scheduleSave);
  }

  @override
  void dispose() {
    _saveTimer?.cancel();
    _descController.dispose();
    _titleController.dispose();
    _addressController.dispose();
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
    _saveTimer = Timer(const Duration(milliseconds: 900), _persist);
  }

  Future<void> _persist() async {
    if (_descController.text.trim().isEmpty && _titleController.text.trim().isEmpty) return;
    setState(() => _saveLabel = 'Saving…');
    final res = _draftId == null
        ? await AuthState.instance.call('POST', '/v1/intel/drafts', body: _draftBody())
        : await AuthState.instance.call('PATCH', '/v1/intel/$_draftId', body: _draftBody());
    if (!mounted) return;
    if (res.ok) {
      _draftId ??= res.data?['id'] as String?;
      setState(() => _saveLabel = 'Draft saved');
    } else {
      setState(() => _saveLabel = 'Save failed — will retry');
    }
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
    final item = _MediaItem(f.name);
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
        1 => _country != null,
        2 => _area != null || _locality != null || (_lng.text.isNotEmpty && _lat.text.isNotEmpty),
        3 => _categoryId != null,
        _ => true,
      };

  void _next() {
    unawaited(_persist());
    if (_step == _steps.length - 2) {
      _submit();
    } else {
      setState(() => _step++);
    }
  }

  void _back() => setState(() => _step = _step == 0 ? 0 : _step - 1);

  Future<void> _submit() async {
    setState(() {
      _submitting = true;
      _publishFailures = [];
    });
    await _persist();
    if (_draftId == null) {
      setState(() {
        _submitting = false;
        _publishFailures = ['Draft could not be saved — check your connection'];
      });
      return;
    }
    final res = await AuthState.instance.call('POST', '/v1/intel/$_draftId/publish');
    if (!mounted) return;
    setState(() => _submitting = false);
    if (res.ok) {
      _publishedRef = res.data?['publicRef'] as String?;
      setState(() => _step = _steps.length - 1);
    } else {
      final msg = res.error ?? 'Publication failed';
      setState(() => _publishFailures = [msg]);
    }
  }

  Future<bool> _confirmExit() async {
    if (_descController.text.isEmpty && _country == null) return true;
    final discard = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Leave composer?'),
        content: Text(_draftId == null
            ? 'Your unsaved draft will be lost.'
            : 'Your draft is saved — you can resume it later from your profile.'),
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
                  for (var i = 0; i < _steps.length; i++)
                    Expanded(
                      child: Container(
                        height: 3,
                        margin: EdgeInsets.only(right: i < _steps.length - 1 ? 4 : 0),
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
            Text('What is happening?', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s5),
            TextField(
              controller: _titleController,
              maxLength: 200,
              decoration: const InputDecoration(hintText: 'Headline (optional)'),
            ),
            TextField(
              controller: _descController,
              maxLines: 6,
              maxLength: 2000,
              onChanged: (_) => setState(() {}),
              decoration: const InputDecoration(
                hintText: 'e.g. Ballot materials arrived 90 minutes late at PU 12-04, Alimosho…',
              ),
            ),
            const SizedBox(height: AppSpacing.s4),
            DropdownButtonFormField<String>(
              value: _reportType,
              decoration: const InputDecoration(labelText: 'Report type'),
              items: [
                for (final e in _reportTypes.entries)
                  DropdownMenuItem(value: e.key, child: Text(e.value)),
              ],
              onChanged: (v) => setState(() {
                _reportType = v ?? 'OBSERVATION';
                _scheduleSave();
              }),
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
      case 1: // Country
        return _OptionsStep(
          title: 'Which country is this about?',
          searchable: true,
          options: {for (final c in _countries) c.id: c.name},
          selected: _country?.id,
          onSelect: (v) => setState(() {
            _country = _countries.firstWhere((c) => c.id == v);
            _area = _locality = _landmark = null;
            _areas = _localities = _landmarks = [];
            _loadAreas(v);
            _scheduleSave();
          }),
        );
      case 2: // Area + locality + landmark + address
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            Text('Where exactly?', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s5),
            DropdownButtonFormField<String>(
              value: _area?.id,
              decoration: const InputDecoration(labelText: 'State / region'),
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
              decoration: const InputDecoration(labelText: 'City / locality'),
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
            const SizedBox(height: AppSpacing.s4),
            TextField(
              controller: _addressController,
              maxLength: 300,
              decoration: const InputDecoration(
                labelText: 'Street / address (optional — stays restricted)',
              ),
              onChanged: (_) => _scheduleSave(),
            ),
          ],
        );
      case 3: // Category
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            Text('What kind of report?', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s5),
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
      case 4: // Evidence
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            Text('Attach evidence', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s3),
            Text(
              'Photos, short video or audio. Files upload directly to storage '
              'and are verified server-side — originals are preserved.',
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
              label: const Text('Add media'),
            ),
          ],
        );
      case 5: // Location confirm + optional coords / event time
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            Text('Confirm the location', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s3),
            Text(
              'Your report pins to '
              '${[_locality?.name, _area?.name, _country?.name].whereType<String>().join(', ')}. '
              'Exact GPS is optional and stays restricted.',
              style: AppTypography.bodySmall.copyWith(color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: AppSpacing.s5),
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
      case 6: // Review
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            Text('Review your report', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s5),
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
      default: // Success
        return Center(
          child: Padding(
            padding: const EdgeInsets.all(AppSpacing.s8),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.check_circle_outline,
                    size: 56, color: context.verificationColors['verified']),
                const SizedBox(height: AppSpacing.s5),
                Text('Report published', style: AppTypography.titleScreen),
                const SizedBox(height: AppSpacing.s3),
                Text(
                  '${_publishedRef ?? ''} is live and unverified — corroboration '
                  'updates its status.',
                  textAlign: TextAlign.center,
                  style: AppTypography.bodySmall.copyWith(color: scheme.onSurfaceVariant),
                ),
                const SizedBox(height: AppSpacing.s6),
                ElevatedButton(
                  onPressed: () => context.pop(),
                  child: const Text('Back to feed'),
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

/// Single-select option list — used for country / area / category steps.
class _OptionsStep extends StatelessWidget {
  const _OptionsStep({
    required this.title,
    required this.options,
    required this.selected,
    required this.onSelect,
    this.searchable = false,
  });

  final String title;
  final Map<String, String> options;
  final String? selected;
  final ValueChanged<String> onSelect;
  final bool searchable;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return _SearchableOptions(
      title: title,
      options: options,
      selected: selected,
      onSelect: onSelect,
      searchable: searchable,
      scheme: scheme,
    );
  }
}

class _SearchableOptions extends StatefulWidget {
  const _SearchableOptions({
    required this.title,
    required this.options,
    required this.selected,
    required this.onSelect,
    required this.searchable,
    required this.scheme,
  });

  final String title;
  final Map<String, String> options;
  final String? selected;
  final ValueChanged<String> onSelect;
  final bool searchable;
  final ColorScheme scheme;

  @override
  State<_SearchableOptions> createState() => _SearchableOptionsState();
}

class _SearchableOptionsState extends State<_SearchableOptions> {
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final entries = widget.options.entries
        .where((e) => e.value.toLowerCase().contains(_query.toLowerCase()))
        .toList();
    final scheme = widget.scheme;
    return ListView(
      padding: const EdgeInsets.all(AppSpacing.s5),
      children: [
        Text(widget.title, style: AppTypography.titleSection),
        if (widget.searchable) ...[
          const SizedBox(height: AppSpacing.s4),
          TextField(
            decoration: const InputDecoration(
              hintText: 'Search…',
              prefixIcon: Icon(Icons.search),
            ),
            onChanged: (v) => setState(() => _query = v),
          ),
        ],
        const SizedBox(height: AppSpacing.s5),
        for (final e in entries.take(60))
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.s3),
            child: Material(
              color: widget.selected == e.key
                  ? scheme.primary.withValues(alpha: 0.10)
                  : scheme.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
              child: InkWell(
                onTap: () => widget.onSelect(e.key),
                borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: AppSpacing.s5,
                    vertical: AppSpacing.s5,
                  ),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
                    border: Border.all(
                      color: widget.selected == e.key
                          ? scheme.primary
                          : scheme.outline.withValues(alpha: 0.5),
                    ),
                  ),
                  child: Row(
                    children: [
                      Expanded(child: Text(e.value, style: AppTypography.body)),
                      if (widget.selected == e.key)
                        Icon(Icons.check, color: scheme.primary, size: 18),
                    ],
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}
