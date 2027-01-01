import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/api.dart';
import '../app/prefs.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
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

String _badgeKey(String? status) => switch (status) {
      'CORROBORATED' => 'corroborated',
      'VERIFIED' => 'verified',
      'DISPUTED' => 'disputed',
      'FALSE_OR_RETRACTED' => 'falseOrRetracted',
      _ => 'unverified',
    };

/// Status hue — honest hierarchy: unverified/developing never reads as an
/// emergency; only ACTIVE gets the caution colour, RESOLVED the calm one.
Color _statusColor(ColorScheme s, String? status) => switch (status) {
      'ACTIVE' => s.tertiary,
      'RESOLVED' || 'CLOSED' => s.primary,
      'DEVELOPING' => s.primary,
      _ => s.onSurfaceVariant,
    };

String _statusLabel(String? s) => switch (s) {
      'DEVELOPING' => 'Developing',
      'ACTIVE' => 'Active',
      'RESOLVED' => 'Resolved',
      'CLOSED' => 'Closed',
      _ => 'Unclassified',
    };

Widget _statusChip(BuildContext context, String? status) {
  final c = _statusColor(Theme.of(context).colorScheme, status);
  return Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
    decoration: BoxDecoration(
      borderRadius: BorderRadius.circular(999),
      border: Border.all(color: c.withValues(alpha: .5)),
    ),
    child: Text(
      _statusLabel(status).toUpperCase(),
      style: AppTypography.caption.copyWith(
        color: c, fontWeight: FontWeight.w700, letterSpacing: .5, fontSize: 10,
      ),
    ),
  );
}

/* ============================ index ============================ */

/// Incident Rooms (Prompt 16) — every open room, filterable by lifecycle.
class IncidentsScreen extends StatefulWidget {
  const IncidentsScreen({super.key});

  @override
  State<IncidentsScreen> createState() => _IncidentsScreenState();
}

class _IncidentsScreenState extends State<IncidentsScreen> {
  List<Map<String, dynamic>>? _items;
  String? _error;
  String _filter = 'all';

  @override
  void initState() {
    super.initState();
    UserPrefs.instance.markExplored('incident-rooms');
    _load();
  }

  Future<void> _load() async {
    final r = await AuthState.instance.call('GET', '/v1/incidents?limit=50');
    if (!mounted) return;
    setState(() {
      if (r.ok) {
        _items = ((r.data?['items'] as List?) ?? const [])
            .cast<Map<String, dynamic>>();
        _error = null;
      } else {
        _error = r.error ?? 'Incident rooms are unavailable right now.';
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final items = (_items ?? const <Map<String, dynamic>>[]).where((i) {
      final s = i['status'] as String?;
      return switch (_filter) {
        'live' => s == 'DEVELOPING' || s == 'ACTIVE',
        'resolved' => s == 'RESOLVED' || s == 'CLOSED',
        _ => true,
      };
    }).toList();

    return ScreenScaffold(
      title: 'Incident Rooms',
      phase: _items == null && _error == null
          ? ScreenPhase.loading
          : _error != null && _items == null
              ? ScreenPhase.error
              : ScreenPhase.ready,
      loadingLabel: 'Checking developing situations…',
      errorMessage: _error,
      onRetry: _load,
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s4),
        children: [
          Text(
            'One organized, continuously updated space per incident — follow a room to get notified when it changes.',
            style: AppTypography.caption,
          ),
          const SizedBox(height: AppSpacing.s3),
          SegmentedButton<String>(
            segments: const [
              ButtonSegment(value: 'all', label: Text('All')),
              ButtonSegment(value: 'live', label: Text('Live')),
              ButtonSegment(value: 'resolved', label: Text('Resolved')),
            ],
            selected: {_filter},
            onSelectionChanged: (s) => setState(() => _filter = s.first),
            showSelectedIcon: false,
          ),
          const SizedBox(height: AppSpacing.s4),
          if (_items != null && items.isEmpty)
            EmptyView(
              icon: Icons.crisis_alert_outlined,
              title: _filter == 'all' ? 'No incident rooms yet' : 'Nothing here',
              body:
                  'Moderators open a room when several reports describe the same situation.',
            ),
          for (final i in items)
            Card(
              margin: const EdgeInsets.only(bottom: AppSpacing.s3),
              child: ListTile(
                contentPadding: const EdgeInsets.all(AppSpacing.s3),
                title: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _statusChip(context, i['status'] as String?),
                    const SizedBox(height: 6),
                    Text(i['title'] as String? ?? '',
                        style: AppTypography.titleCard),
                  ],
                ),
                subtitle: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if ((i['summary'] as String?)?.isNotEmpty == true)
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text(
                          i['summary'] as String,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: AppTypography.caption,
                        ),
                      ),
                    const SizedBox(height: 6),
                    Text(
                      '${i['publicRef']} · '
                      '${[
                        (i['adminArea'] as Map?)?['name'],
                        (i['country'] as Map?)?['name'],
                      ].whereType<String>().join(', ')}'
                      ' · ${(i['_count'] as Map?)?['reports'] ?? 0} reports'
                      ' · started ${_relTime(i['startedAt'] as String?)}',
                      style: AppTypography.caption,
                    ),
                  ],
                ),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => context
                    .push(AppRoutes.incidentsRoom(i['publicRef'] as String)),
              ),
            ),
        ],
      ),
    );
  }
}

/* ============================ room ============================ */

/// The incident room — hero, stats, timeline, reports, evidence, discussion.
class IncidentRoomScreen extends StatefulWidget {
  const IncidentRoomScreen({super.key, required this.incidentId});

  final String incidentId;

  @override
  State<IncidentRoomScreen> createState() => _IncidentRoomScreenState();
}

class _IncidentRoomScreenState extends State<IncidentRoomScreen> {
  Map<String, dynamic>? _room;
  List<Map<String, dynamic>> _comments = [];
  final _draft = TextEditingController();
  String? _error;
  bool _posting = false;
  bool _followBusy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _draft.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final r = await AuthState.instance.call('GET', '/v1/incidents/${widget.incidentId}/room');
    final c =
        await AuthState.instance.call('GET', '/v1/incidents/${widget.incidentId}/comments');
    if (!mounted) return;
    setState(() {
      if (r.ok) {
        _room = r.data as Map<String, dynamic>;
        _error = null;
      } else {
        _error = r.error ?? "We couldn't find that incident room.";
      }
      if (c.ok) {
        _comments = ((c.data?['items'] as List?) ?? const [])
            .cast<Map<String, dynamic>>();
      }
    });
  }

  Future<void> _follow([String? freq]) async {
    if (_followBusy) return;
    setState(() => _followBusy = true);
    final f = freq ??
        (_room?['viewer'] as Map?)?['frequency'] as String? ??
        'INSTANT';
    final r = await AuthState.instance.call('POST',
        '/v1/incidents/${widget.incidentId}/follow',
        body: {'frequency': f});
    if (!mounted) return;
    setState(() {
      _followBusy = false;
      if (r.ok) {
        _room = {..._room!, 'viewer': {'following': true, 'frequency': f}};
      }
    });
    if (r.ok) OiHaptics.success();
  }

  Future<void> _unfollow() async {
    setState(() => _followBusy = true);
    final r =
        await AuthState.instance.call('DELETE', '/v1/incidents/${widget.incidentId}/follow');
    if (!mounted) return;
    setState(() {
      _followBusy = false;
      if (r.ok) {
        _room = {
          ..._room!,
          'viewer': {'following': false, 'frequency': null}
        };
      }
    });
  }

  Future<void> _postComment() async {
    final body = _draft.text.trim();
    if (body.isEmpty || _posting) return;
    setState(() => _posting = true);
    final r = await AuthState.instance.call(
        'POST', '/v1/incidents/${widget.incidentId}/comments',
        body: {'body': body});
    if (!mounted) return;
    setState(() {
      _posting = false;
      if (r.ok) {
        _comments = [r.data as Map<String, dynamic>, ..._comments];
        _draft.clear();
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ScreenScaffold(
      title: 'Incident Room',
      phase: _room == null && _error == null
          ? ScreenPhase.loading
          : _error != null && _room == null
              ? ScreenPhase.error
              : ScreenPhase.ready,
      loadingLabel: 'Opening the room…',
      errorMessage: _error,
      onRetry: _load,
      child: _room == null
          ? const SizedBox.shrink()
          : ListView(
              padding: const EdgeInsets.all(AppSpacing.s4),
              children: [
                _hero(scheme),
                const SizedBox(height: AppSpacing.s4),
                _stats(scheme),
                const SizedBox(height: AppSpacing.s4),
                _timeline(scheme),
                const SizedBox(height: AppSpacing.s5),
                _reports(scheme),
                const SizedBox(height: AppSpacing.s5),
                _evidence(scheme),
                const SizedBox(height: AppSpacing.s5),
                _discussion(scheme),
              ],
            ),
    );
  }

  /* ------------------------------ sections ------------------------------ */

  Widget _hero(ColorScheme scheme) {
    final inc = _room!['incident'] as Map<String, dynamic>;
    final viewer = (_room!['viewer'] as Map?) ?? const {};
    final following = viewer['following'] == true;
    final freq = viewer['frequency'] as String?;
    final stats = (_room!['stats'] as Map?) ?? const {};
    final verif = (_room!['verification'] as Map?) ?? const {};

    return Container(
      padding: const EdgeInsets.all(AppSpacing.s4),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHighest.withValues(alpha: .5),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          _statusChip(context, inc['status'] as String?),
          const Spacer(),
          Text(inc['publicRef'] as String? ?? '',
              style: AppTypography.caption),
        ]),
        const SizedBox(height: 8),
        Text(inc['title'] as String? ?? '', style: AppTypography.titleSection),
        const SizedBox(height: 4),
        Text(
          '${inc['place'] ?? ''} · started ${_relTime(inc['startedAt'] as String?)}'
          '${inc['resolvedAt'] != null ? ' · resolved ${_relTime(inc['resolvedAt'] as String?)}' : ''}',
          style: AppTypography.caption,
        ),
        if ((inc['summary'] as String?)?.isNotEmpty == true) ...[
          const SizedBox(height: 8),
          Text(inc['summary'] as String, style: AppTypography.body),
        ],
        const SizedBox(height: 8),
        Container(
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: scheme.primary.withValues(alpha: .07),
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: scheme.primary.withValues(alpha: .2)),
          ),
          child: Row(children: [
            Icon(Icons.verified_outlined, size: 15, color: scheme.primary),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                (stats['reports'] ?? 0) == 0
                    ? 'No reports attached yet.'
                    : (verif['verifiedPct'] ?? 0) > 0
                        ? '${verif['verifiedPct']}% of attached reports are verified or corroborated.'
                        : 'Reports attached are still awaiting verification.',
                style: AppTypography.caption,
              ),
            ),
          ]),
        ),
        if (_room!['restricted'] == true) ...[
          const SizedBox(height: 8),
          Text(
            "This incident's country is outside your access — some content may be withheld by regional policy.",
            style: AppTypography.caption.copyWith(color: scheme.tertiary),
          ),
        ],
        const SizedBox(height: 10),
        if (AuthState.instance.signedIn)
          Wrap(spacing: 8, runSpacing: 8, children: [
            if (following) ...[
              for (final f in const ['INSTANT', 'DIGEST', 'MUTED'])
                ChoiceChip(
                  label: Text(
                    switch (f) {
                      'INSTANT' => 'Instant',
                      'DIGEST' => 'Digest',
                      _ => 'Muted',
                    },
                    style: AppTypography.caption,
                  ),
                  selected: freq == f,
                  onSelected: (_) {
                    OiHaptics.select();
                    _follow(f);
                  },
                ),
              OutlinedButton.icon(
                icon: const Icon(Icons.notifications_off_outlined, size: 16),
                label: const Text('Unfollow'),
                onPressed: _followBusy ? null : _unfollow,
              ),
            ] else
              FilledButton.icon(
                icon: const Icon(Icons.notifications_active_outlined,
                    size: 16),
                label: const Text('Follow room'),
                onPressed: _followBusy ? null : () => _follow(),
              ),
          ]),
      ]),
    );
  }

  Widget _stats(ColorScheme scheme) {
    final s = (_room!['stats'] as Map?) ?? const {};
    final cells = <(String, int)>[
      ('Reports', s['reports'] as int? ?? 0),
      ('Contributors', s['contributors'] as int? ?? 0),
      ('Evidence', s['evidence'] as int? ?? 0),
      ('Updates', s['updates'] as int? ?? 0),
      ('Discussed', s['comments'] as int? ?? 0),
      ('Followers', s['followers'] as int? ?? 0),
    ];
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        for (final (label, n) in cells)
          Container(
            width: (MediaQuery.of(context).size.width - 32 - 16) / 3,
            padding: const EdgeInsets.symmetric(vertical: 10),
            decoration: BoxDecoration(
              color: scheme.surfaceContainerHighest.withValues(alpha: .35),
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: scheme.outlineVariant),
            ),
            child: Column(children: [
              Text('$n', style: AppTypography.statSmall),
              Text(label, style: AppTypography.caption),
            ]),
          ),
      ],
    );
  }

  Widget _timeline(ColorScheme scheme) {
    final tl = ((_room!['timeline'] as List?) ?? const [])
        .cast<Map<String, dynamic>>();
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      _secH(Icons.timeline, 'Timeline'),
      if (tl.isEmpty)
        Text('Nothing recorded yet.', style: AppTypography.caption),
      for (final t in tl)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Icon(
                switch (t['kind']) {
                  'INCIDENT_UPDATE' => Icons.campaign_outlined,
                  'STATUS' => Icons.flag_outlined,
                  'REPORT_UPDATE' => Icons.update,
                  _ => Icons.fiber_manual_record,
                },
                size: 14,
                color: t['kind'] == 'INCIDENT_UPDATE'
                    ? scheme.secondary
                    : scheme.primary,
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: scheme.surfaceContainerHighest.withValues(alpha: .3),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: scheme.outlineVariant),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '${switch (t['kind']) {
                        'REPORT' => 'Report filed',
                        'REPORT_UPDATE' => 'Report update',
                        'INCIDENT_UPDATE' => 'Room update',
                        _ => 'Status change',
                      }} · submitted ${_relTime(t['at'] as String?)}'
                      '${t['eventAt'] != null ? ' · occurred ${_relTime(t['eventAt'] as String?)}' : ''}',
                      style: AppTypography.caption,
                    ),
                    if ((t['title'] as String?)?.isNotEmpty == true)
                      Text(t['title'] as String,
                          style: AppTypography.titleCard),
                    if ((t['body'] as String?)?.isNotEmpty == true)
                      Text(t['body'] as String, style: AppTypography.body),
                    if (t['status'] is Map)
                      Text(
                        'Status: ${(t['status'] as Map)['from'] ?? '—'} → ${(t['status'] as Map)['to'] ?? '—'}',
                        style: AppTypography.caption,
                      ),
                    const SizedBox(height: 4),
                    Row(children: [
                      if ((t['contributor'] as String?)?.isNotEmpty == true)
                        Expanded(
                          child: Text(t['contributor'] as String,
                              style: AppTypography.caption),
                        ),
                      if ((t['attachments'] as int? ?? 0) > 0)
                        Text('${t['attachments']} attachments',
                            style: AppTypography.caption),
                      if ((t['reviewStatus'] as String?) != null &&
                          t['kind'] == 'REPORT')
                        VerificationBadge(
                          status: _badgeKey(t['reviewStatus'] as String?),
                          compact: true,
                        ),
                    ]),
                  ],
                ),
              ),
            ),
          ]),
        ),
    ]);
  }

  Widget _reports(ColorScheme scheme) {
    final reports = ((_room!['reports'] as List?) ?? const [])
        .cast<Map<String, dynamic>>();
    final origin = _room!['originalReport'] as Map<String, dynamic>?;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      _secH(Icons.description_outlined, 'Attached reports'),
      for (final r in reports)
        Card(
          margin: const EdgeInsets.only(bottom: 8),
          child: ListTile(
            leading: r == origin
                ? Icon(Icons.bolt, color: scheme.primary, size: 18)
                : null,
            title: Text(
              (r['title'] as String?) ??
                  ((r['excerpt'] as String? ?? '').length > 80
                      ? '${(r['excerpt'] as String).substring(0, 80)}…'
                      : (r['excerpt'] as String? ?? '')),
              style: AppTypography.titleCard,
            ),
            subtitle: Text(
              '${r['publicRef']} · '
              '${(r['contributor'] as Map?)?['displayName'] ??
                  ((r['contributor'] as Map?)?['handle'] != null
                      ? '@${(r['contributor'] as Map)['handle']}'
                      : 'Anonymous')} · ${_relTime(r['publishedAt'] as String?)}'
              '${r['eventAt'] != null ? ' · occurred ${_relTime(r['eventAt'] as String?)}' : ''}',
              style: AppTypography.caption,
            ),
            trailing: VerificationBadge(
              status: _badgeKey(r['verificationStatus'] as String?),
              compact: true,
            ),
            onTap: () =>
                context.push(AppRoutes.intel(r['publicRef'] as String)),
          ),
        ),
    ]);
  }

  Widget _evidence(ColorScheme scheme) {
    final reports = ((_room!['reports'] as List?) ?? const [])
        .cast<Map<String, dynamic>>();
    final ev = <Map<String, dynamic>>[
      for (final r in reports)
        ...(((r['evidence'] as List?) ?? const [])
            .cast<Map<String, dynamic>>())
    ];
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      _secH(Icons.attach_file, 'Evidence & media'),
      if (ev.isEmpty)
        Text('No evidence attached yet.', style: AppTypography.caption),
      for (final e in ev)
        Container(
          margin: const EdgeInsets.only(bottom: 8),
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: scheme.surfaceContainerHighest.withValues(alpha: .3),
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: scheme.outlineVariant),
          ),
          child: Row(children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    (e['note'] as String?) ?? (e['url'] as String? ?? ''),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: AppTypography.body,
                  ),
                  Text(
                    '${e['kind']} · ${_relTime(e['submittedAt'] as String?)}'
                    '${e['submittedBy'] != null ? ' · by ${e['submittedBy']}' : ''}',
                    style: AppTypography.caption,
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Text(
              (e['reviewStatus'] as String? ?? '')
                  .toLowerCase()
                  .replaceAll('_', ' '),
              style: AppTypography.caption
                  .copyWith(fontWeight: FontWeight.w700),
            ),
          ]),
        ),
    ]);
  }

  Widget _discussion(ColorScheme scheme) {
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      _secH(Icons.forum_outlined, 'Discussion'),
      if (AuthState.instance.signedIn) ...[
        TextField(
          controller: _draft,
          maxLines: 3,
          minLines: 2,
          maxLength: 1000,
          decoration: const InputDecoration(
            hintText: 'Share what you know about this incident…',
            isDense: true,
          ),
        ),
        Align(
          alignment: Alignment.centerRight,
          child: FilledButton(
            onPressed: _posting ? null : _postComment,
            child: Text(_posting ? 'Posting…' : 'Post'),
          ),
        ),
        const SizedBox(height: 8),
      ] else
        Text('Sign in to join the discussion.', style: AppTypography.caption),
      for (final c in _comments)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Icon(Icons.account_circle_outlined, size: 28),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${(c['author'] as Map?)?['profile']?['displayName'] ??
                        '@${(c['author'] as Map?)?['handle'] ?? 'unknown'}'} · ${_relTime(c['createdAt'] as String?)}',
                    style: AppTypography.caption,
                  ),
                  Text(c['body'] as String? ?? '', style: AppTypography.body),
                ],
              ),
            ),
            if (AuthState.instance.signedIn)
              IconButton(
                icon: const Icon(Icons.flag_outlined, size: 16),
                tooltip: 'Report comment',
                visualDensity: VisualDensity.compact,
                onPressed: () => showReportSheet(
                  context,
                  path: '/v1/comments/${c['id']}/report',
                  subject: 'Report this comment — moderators will review it.',
                ),
              ),
          ]),
        ),
      if (_comments.isEmpty)
        Text('No discussion yet.', style: AppTypography.caption),
    ]);
  }

  Widget _secH(IconData icon, String label) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Row(children: [
          Icon(icon, size: 15, color: Theme.of(context).colorScheme.primary),
          const SizedBox(width: 6),
          Text(label.toUpperCase(),
              style: AppTypography.caption.copyWith(
                fontWeight: FontWeight.w700,
                letterSpacing: .8,
              )),
        ]),
      );
}
