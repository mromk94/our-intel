import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/api.dart';
import '../app/prefs.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/motion.dart';
import '../design_system/tokens.dart';

String _relTime(String? iso) {
  if (iso == null || iso.isEmpty) return '';
  final at = DateTime.tryParse(iso);
  if (at == null) return '';
  final s = DateTime.now().difference(at).inSeconds.clamp(0, 1 << 31);
  if (s < 60) return 'just now';
  if (s < 3600) return '${s ~/ 60}m ago';
  if (s < 86400) return '${s ~/ 3600}h ago';
  return '${s ~/ 86400}d ago';
}

const _kinds = [
  ('MORNING', 'Morning'),
  ('EVENING', 'Evening'),
  ('WEEKLY', 'Weekly'),
  ('MANUAL', 'Manual'),
];

/// Your Daily Briefing — a personalized editorial digest built only from
/// real platform data; verified items are kept apart from community
/// submissions.
class BriefingScreen extends StatefulWidget {
  const BriefingScreen({super.key});

  @override
  State<BriefingScreen> createState() => _BriefingScreenState();
}

class _BriefingScreenState extends State<BriefingScreen> {
  String _kind = 'MORNING';
  Map<String, dynamic>? _data;
  bool _loading = true;
  String? _error;
  int _seq = 0;

  @override
  void initState() {
    super.initState();
    UserPrefs.instance.markExplored('briefing');
    _load();
  }

  Future<void> _load() async {
    final my = ++_seq;
    setState(() {
      _loading = true;
      _error = null;
    });
    final r = await AuthState.instance.call('GET', '/v1/briefing?kind=$_kind');
    if (!mounted || my != _seq) return;
    setState(() {
      _loading = false;
      if (r.ok) {
        _data = r.data as Map<String, dynamic>;
      } else {
        _error = r.error ?? "Couldn't build your briefing";
      }
    });
  }

  Future<void> _generate() async {
    final r = await AuthState.instance
        .call('POST', '/v1/briefing/generate', body: {'kind': _kind});
    if (!mounted) return;
    if (r.ok) {
      setState(() => _data = r.data as Map<String, dynamic>);
      OiHaptics.success();
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('Your briefing is ready.')));
    } else {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(r.error ?? 'Failed')));
    }
  }

  Future<void> _openSchedule() async {
    final r = await AuthState.instance.call('GET', '/v1/briefing/preferences');
    if (!mounted) return;
    if (!r.ok) {
      ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(r.error ?? 'Could not load settings')));
      return;
    }
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => _BriefingScheduleSheet(prefs: r.data as Map<String, dynamic>),
    );
  }

  List<Map<String, dynamic>> _list(String path) {
    final s = _data?['sections'] as Map<String, dynamic>?;
    final v = s?[path];
    return v is List ? v.cast<Map<String, dynamic>>() : const [];
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final dev = (_data?['sections']?['developments'] as Map?) ?? const {};
    final verified =
        ((dev['verified'] as List?) ?? const []).cast<Map<String, dynamic>>();
    final unverified =
        ((dev['unverified'] as List?) ?? const []).cast<Map<String, dynamic>>();
    final incidents = _list('incidents');
    final community = _list('community');
    final resolved = _list('resolved');
    final trending = _list('trending');

    return ScreenScaffold(
      title: 'Your Briefing',
      actions: [
        IconButton(
          icon: const Icon(Icons.schedule_rounded),
          tooltip: 'Delivery schedule',
          onPressed: _openSchedule,
        ),
      ],
      child: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            // Masthead
            Text(
              DateTime.now().toLocal().toString().split(' ').first,
              style: AppTypography.meta,
            ),
            Text(
              _data == null
                  ? 'Assembling your brief…'
                  : '${_data!['scope'] ?? 'Global'} · last ${_data!['windowHours']}h'
                      '${_data!['personalized'] == true ? '' : ' · not personalized yet'}',
              style: AppTypography.bodySmall
                  .copyWith(color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: AppSpacing.s3),
            Wrap(
              spacing: AppSpacing.s2,
              children: [
                for (final (k, label) in _kinds)
                  ChoiceChip(
                    label: Text(label),
                    selected: _kind == k,
                    onSelected: (_) {
                      OiHaptics.select();
                      setState(() => _kind = k);
                      _load();
                    },
                  ),
                ActionChip(
                  avatar: const Icon(Icons.bolt_rounded, size: 16),
                  label: const Text('Generate'),
                  onPressed: _generate,
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.s4),

            if (_loading)
              const Padding(
                padding: EdgeInsets.all(AppSpacing.s6),
                child: Center(child: Column(children: [
                  CircularProgressIndicator(),
                  SizedBox(height: AppSpacing.s4),
                  LoadingNote('Assembling your briefing…'),
                ])),
              )
            else if (_error != null)
              EmptyView(
                icon: Icons.newspaper_rounded,
                title: 'Briefing unavailable',
                body: _error!,
                actionLabel: 'Retry',
                onAction: _load,
              )
            else ...[
              _SectionHead('Top developments', scheme),
              if (verified.isEmpty && unverified.isEmpty)
                Text('Nothing new in your scope this window.',
                    style: AppTypography.bodySmall),
              for (final r in verified) _ReportTile(r: r, verified: true),
              if (unverified.isNotEmpty) ...[
                const SizedBox(height: AppSpacing.s2),
                Text('From the community — not yet verified',
                    style: AppTypography.meta
                        .copyWith(color: scheme.onSurfaceVariant)),
                const SizedBox(height: AppSpacing.s2),
                for (final r in unverified) _ReportTile(r: r),
              ],

              if (incidents.isNotEmpty) ...[
                _SectionHead('Incidents you follow', scheme),
                for (final i in incidents) _IncidentTile(i: i),
              ],

              if (community.isNotEmpty) ...[
                _SectionHead('Community updates', scheme),
                for (final r in community) _ReportTile(r: r),
              ],

              if (resolved.isNotEmpty) ...[
                _SectionHead('Recently resolved', scheme),
                for (final i in resolved) _ResolvedTile(i: i),
              ],

              if (trending.isNotEmpty) ...[
                _SectionHead('Trending subjects', scheme),
                Wrap(
                  spacing: AppSpacing.s2,
                  runSpacing: AppSpacing.s2,
                  children: [
                    for (final t in trending)
                      ActionChip(
                        label: Text('${t['reports']} reports this window'),
                        onPressed: () => context.push(AppRoutes.trends),
                      ),
                  ],
                ),
              ],
            ],
            const SizedBox(height: AppSpacing.s8),
          ],
        ),
      ),
    );
  }
}

class _SectionHead extends StatelessWidget {
  const _SectionHead(this.title, this.scheme);
  final String title;
  final ColorScheme scheme;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(
          top: AppSpacing.s5, bottom: AppSpacing.s3),
      child: Row(
        children: [
          Container(
            width: 18,
            height: 3,
            decoration: BoxDecoration(
              color: scheme.primary,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          const SizedBox(width: AppSpacing.s3),
          Text(title, style: AppTypography.titleSection),
        ],
      ),
    );
  }
}

class _ReportTile extends StatelessWidget {
  const _ReportTile({required this.r, this.verified = false});
  final Map<String, dynamic> r;
  final bool verified;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Card(
      margin: const EdgeInsets.only(bottom: AppSpacing.s2),
      child: InkWell(
        borderRadius: BorderRadius.circular(AppRadius.lg.toDouble()),
        onTap: () => context.push('/intel/${r['publicRef'] ?? r['id']}'),
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.s4),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                ((r['category'] as Map?)?['label'] as String?) ?? 'General',
                style: AppTypography.caption.copyWith(color: scheme.primary),
              ),
              const SizedBox(height: 4),
              Text(r['title'] ?? '', style: AppTypography.bodySmall),
              const SizedBox(height: 4),
              Row(
                children: [
                  Icon(
                    verified ? Icons.verified_rounded : Icons.circle_outlined,
                    size: 13,
                    color: verified ? scheme.primary : scheme.onSurfaceVariant,
                  ),
                  const SizedBox(width: 4),
                  Expanded(
                    child: Text(
                      '${verified ? 'Verified' : 'Community submission'} · ${r['place'] ?? ''} · ${_relTime(r['publishedAt'] as String?)}',
                      style: AppTypography.meta
                          .copyWith(color: scheme.onSurfaceVariant),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 2),
              Text('Source: ${r['publicRef']}',
                  style: AppTypography.caption.copyWith(color: scheme.primary)),
            ],
          ),
        ),
      ),
    );
  }
}

class _IncidentTile extends StatelessWidget {
  const _IncidentTile({required this.i});
  final Map<String, dynamic> i;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final newReports =
        ((i['newReports'] as List?) ?? const []).cast<Map<String, dynamic>>();
    final newUpdates =
        ((i['newUpdates'] as List?) ?? const []).cast<Map<String, dynamic>>();
    return Card(
      margin: const EdgeInsets.only(bottom: AppSpacing.s2),
      child: InkWell(
        borderRadius: BorderRadius.circular(AppRadius.lg.toDouble()),
        onTap: () => context
            .push('/incidents/${i['publicRef'] ?? i['id']}'),
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.s4),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('${i['status']} · ${i['publicRef']} · ${i['place']}',
                  style: AppTypography.caption
                      .copyWith(color: scheme.onSurfaceVariant)),
              const SizedBox(height: 4),
              Text(i['title'] ?? '', style: AppTypography.bodySmall),
              if (newReports.isNotEmpty || newUpdates.isNotEmpty) ...[
                const SizedBox(height: 4),
                Text(
                  '${newReports.length} new reports · ${newUpdates.length} updates',
                  style: AppTypography.caption.copyWith(color: scheme.primary),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _ResolvedTile extends StatelessWidget {
  const _ResolvedTile({required this.i});
  final Map<String, dynamic> i;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Card(
      margin: const EdgeInsets.only(bottom: AppSpacing.s2),
      child: InkWell(
        borderRadius: BorderRadius.circular(AppRadius.lg.toDouble()),
        onTap: () => context
            .push('/incidents/${i['publicRef'] ?? i['id']}'),
        child: ListTile(
          leading: Icon(Icons.check_circle_rounded, color: scheme.primary),
          title: Text(i['title'] ?? '', style: AppTypography.bodySmall),
          subtitle: Text(
            '${i['place'] ?? ''} · resolved ${_relTime(i['resolvedAt'] as String?)}',
            style: AppTypography.meta,
          ),
        ),
      ),
    );
  }
}

/// Delivery-schedule sheet — toggles + local times persisted via
/// PUT /v1/briefing/preferences.
class _BriefingScheduleSheet extends StatefulWidget {
  const _BriefingScheduleSheet({required this.prefs});
  final Map<String, dynamic> prefs;

  @override
  State<_BriefingScheduleSheet> createState() => _BriefingScheduleSheetState();
}

class _BriefingScheduleSheetState extends State<_BriefingScheduleSheet> {
  late Map<String, dynamic> _prefs;

  @override
  void initState() {
    super.initState();
    _prefs = Map<String, dynamic>.from(widget.prefs);
  }

  Map<String, dynamic> get _enabled =>
      (_prefs['enabled'] as Map?)?.cast<String, dynamic>() ?? const {};
  Map<String, dynamic> get _times =>
      (_prefs['times'] as Map?)?.cast<String, dynamic>() ?? const {};

  Future<void> _save(Map<String, dynamic> patch) async {
    final r = await AuthState.instance
        .call('PUT', '/v1/briefing/preferences', body: patch);
    if (!mounted) return;
    if (r.ok) {
      setState(() => _prefs = r.data as Map<String, dynamic>);
    } else {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(r.error ?? 'Save failed')));
    }
  }

  Future<void> _pickTime(String key, String current) async {
    final parts = current.split(':');
    final picked = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(
          hour: int.tryParse(parts[0]) ?? 7,
          minute: int.tryParse(parts.length > 1 ? parts[1] : '0') ?? 0),
    );
    if (picked == null) return;
    final hh = picked.hour.toString().padLeft(2, '0');
    final mm = picked.minute.toString().padLeft(2, '0');
    await _save({
      'times': {..._times, key: '$hh:$mm'},
    });
  }

  Widget _row(String label, String flag, String timeKey, IconData icon) {
    final on = _enabled[flag] == true;
    final time = (_times[timeKey] as String?) ?? '07:00';
    return SwitchListTile(
      secondary: Icon(icon, size: 20),
      title: Text(label, style: AppTypography.bodySmall),
      subtitle: on
          ? InkWell(
              onTap: () => _pickTime(timeKey, time),
              child: Text('at $time — tap to change',
                  style: AppTypography.caption
                      .copyWith(color: Theme.of(context).colorScheme.primary)),
            )
          : null,
      value: on,
      onChanged: (v) => _save({'enabled': {..._enabled, flag: v}}),
    );
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.s5),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Delivery schedule', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s2),
            Text(
              'Your briefing arrives as a notification at the times you pick (${_prefs['tz'] ?? 'UTC'}).',
              style: AppTypography.meta,
            ),
            _row('Morning briefing', 'morning', 'morning', Icons.wb_sunny_outlined),
            _row('Evening briefing', 'evening', 'evening', Icons.nightlight_outlined),
            _row('Weekly digest', 'weekly', 'weeklyHour', Icons.calendar_view_week_rounded),
            const SizedBox(height: AppSpacing.s3),
          ],
        ),
      ),
    );
  }
}
