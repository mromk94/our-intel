import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../app/api.dart';
import '../app/offline.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/theme.dart';
import '../design_system/plain.dart';
import '../design_system/tokens.dart';

/// Intel detail — real report, evidence-weighted confirm, reactions,
/// repost/bookmark, share link, and a threaded comment composer.
class IntelDetailScreen extends StatefulWidget {
  const IntelDetailScreen({super.key, required this.intelId});

  final String intelId;

  @override
  State<IntelDetailScreen> createState() => _IntelDetailScreenState();
}

class _IntelDetailScreenState extends State<IntelDetailScreen> {
  Map<String, dynamic>? _report;
  final List<Map<String, dynamic>> _comments = [];
  String? _commentCursor;
  String? _error;
  int? _staleAt;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final r = await AuthState.instance.call('GET', '/v1/intel/${widget.intelId}');
    final c = await AuthState.instance
        .call('GET', '/v1/intel/${widget.intelId}/comments');
    final cached = r.ok ? null : await cacheGet('intel-${widget.intelId}');
    if (!mounted) return;
    setState(() {
      if (r.ok) {
        _report = r.data as Map<String, dynamic>;
        _staleAt = null;
        unawaited(cacheSet('intel-${widget.intelId}', r.data)); // readable offline
      } else if (cached != null) {
        _report = Map<String, dynamic>.from(cached.data as Map);
        _staleAt = cached.savedAt;
      } else {
        _error = Plain.friendlyError(r.error, fallback: "We couldn't find that report — it may have been removed.");
      }
      if (c.ok) {
        final data = c.data as Map<String, dynamic>;
        _comments.addAll((data['items'] as List).cast<Map<String, dynamic>>());
        _commentCursor = data['meta']?['nextCursor'] as String?;
      }
    });
  }

  Future<void> _act(String action) async {
    final report = _report!;
    final viewer = Map<String, dynamic>.from(
        (report['viewer'] as Map?)?.cast<String, dynamic>() ??
            {'reactions': <dynamic>[], 'reposted': false, 'bookmarked': false, 'confirmed': false});
    final snapshot = Map<String, dynamic>.from(report);
    final id = widget.intelId;

    void apply(void Function() fn) => setState(() {
          fn();
          report['viewer'] = viewer;
        });

    if (action == 'react') {
      final active = (viewer['reactions'] as List? ?? []).contains('UPVOTE');
      apply(() => viewer['reactions'] = active ? <dynamic>[] : ['UPVOTE']);
      final r = await AuthState.instance
          .call(active ? 'DELETE' : 'PUT', '/v1/intel/$id/reactions/UPVOTE');
      if (!r.ok && mounted) setState(() => report.addAll(snapshot));
    } else if (action == 'bookmark' || action == 'repost') {
      final key = '${action}ed';
      final was = viewer[key] == true;
      apply(() => viewer[key] = !was);
      final r = await AuthState.instance
          .call(was ? 'DELETE' : 'POST', '/v1/intel/$id/$action');
      if (!r.ok && mounted) setState(() => report.addAll(snapshot));
    } else if (action == 'confirm' && viewer['confirmed'] != true) {
      apply(() => viewer['confirmed'] = true);
      final r = await AuthState.instance
          .call('POST', '/v1/verification/reports/$id/confirm');
      if (!r.ok && mounted) setState(() => report.addAll(snapshot));
    }
  }

  Future<void> _postComment(String body, {String? parentId}) async {
    final r = await AuthState.instance.call('POST', '/v1/intel/${widget.intelId}/comments',
        body: {'body': body, if (parentId != null) 'parentId': parentId});
    if (r.ok && mounted) {
      setState(() => _comments.insert(0, r.data as Map<String, dynamic>));
    } else if (mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(r.error ?? 'Comment failed')));
    }
  }

  Future<void> _share() async {
    final ref = _report?['publicRef'] ?? widget.intelId;
    await Clipboard.setData(ClipboardData(text: '/intel/$ref'));
    if (mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('Share link copied')));
    }
  }

  Future<void> _reportContent() async {
    final r = await AuthState.instance
        .call('POST', '/v1/intel/${widget.intelId}/report', body: {'reason': 'OTHER'});
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(r.ok ? 'Reported to moderators' : (r.error ?? 'Failed'))));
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
    final scheme = Theme.of(context).colorScheme;
    final signedIn = AuthState.instance.signedIn;

    if (_error != null) {
      return ScreenScaffold(
        title: 'Report',
        child: EmptyView(icon: Icons.error_outline, title: "Couldn't load this report",
            body: _error!, actionLabel: 'Retry', onAction: _load),
      );
    }
    if (_report == null) {
      return const ScreenScaffold(title: 'Report', child: Center(child: CircularProgressIndicator()));
    }

    final r = _report!;
    final country = r['country'] as Map? ?? {};
    final area = r['adminArea'] as Map? ?? {};
    final locality = r['locality'] as Map? ?? {};
    final landmark = r['landmark'] as Map? ?? {};
    final category = r['category'] as Map? ?? {};
    final author = r['author'] as Map?;
    final counts = r['_count'] as Map? ?? {};
    final media = (r['media'] as List?) ?? [];
    final viewer = (r['viewer'] as Map?) ?? {};
    final confirmed = viewer['confirmed'] == true;

    return ScreenScaffold(
      title: 'Report',
      actions: [
        IconButton(
          icon: Icon(viewer['bookmarked'] == true ? Icons.bookmark : Icons.bookmark_outline),
          tooltip: 'Save report',
          onPressed: signedIn ? () => _act('bookmark') : null,
        ),
        IconButton(icon: const Icon(Icons.share_outlined), tooltip: 'Share', onPressed: _share),
        if (signedIn)
          IconButton(icon: const Icon(Icons.flag_outlined), tooltip: 'Report content',
              onPressed: _reportContent),
        IconButton(
          icon: const Icon(Icons.history),
          tooltip: 'Timeline',
          onPressed: () => context.push(AppRoutes.intelTimeline(widget.intelId)),
        ),
      ],
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          if (_staleAt != null)
            Padding(
              padding: const EdgeInsets.only(bottom: AppSpacing.s4),
              child: Text(
                '📥 Saved copy from ${cacheAge(_staleAt!)} — may be out of date.',
                style: AppTypography.caption.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant),
              ),
            ),
          LocationHeader(
            countryCode: (country['iso2'] ?? 'UN') as String,
            country: (country['name'] ?? 'Unknown') as String,
            region: area['name'] as String?,
            locality: locality['name'] as String?,
            landmark: landmark['name'] as String?,
            categoryLabel: category['label'] as String?,
            categoryKey: category['key'] as String?,
          ),
          const SizedBox(height: AppSpacing.s4),
          if (r['title'] != null) ...[
            Text(r['title'] as String, style: AppTypography.titleScreen),
            const SizedBox(height: AppSpacing.s3),
          ],
          Text(
            '${author == null ? 'Anonymous report' : ((author['profile'] as Map?)?['displayName'] ?? '@${author['handle']}')}'
            ' · ${_rel((r['publishedAt'] ?? r['createdAt']) as String?)} · ${r['publicRef']}',
            style: AppTypography.meta.copyWith(color: scheme.onSurfaceVariant),
          ),
          const SizedBox(height: AppSpacing.s4),
          Wrap(
            spacing: AppSpacing.s3,
            children: [
              VerificationBadge(status: (r['verificationStatus'] as String?)?.toLowerCase() ?? 'unverified'),
              if (r['incidentStatus'] != null)
                StatusIndicator(status: (r['incidentStatus'] as String).toLowerCase()),
            ],
          ),
          _WhyStatus(intelId: widget.intelId, signedIn: signedIn),
          const SizedBox(height: AppSpacing.s5),
          Text((r['description'] ?? '') as String, style: AppTypography.body),
          if (r['addressText'] != null)
            Text('📍 ${r['addressText']}', style: AppTypography.meta),
          for (final m in media) ...[
            const SizedBox(height: AppSpacing.s4),
            if (m['kind'] == 'IMAGE')
              ClipRRect(
                borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
                child: Image.network((m['url'] ?? m['thumbnailUrl']) as String,
                    fit: BoxFit.cover,
                    errorBuilder: (_, __, ___) => const SizedBox.shrink()),
              )
            else
              Text('🎬 Media attached (${m['kind']})', style: AppTypography.meta),
          ],
          const SizedBox(height: AppSpacing.s6),
          const OiHint(
            id: 'intel-confirm',
            text: 'Only confirm something you personally observed or can genuinely support — confirmations are not likes.',
          ),
          Row(
            children: [
              Expanded(
                child: ElevatedButton.icon(
                  onPressed: signedIn && !confirmed ? () => _act('confirm') : null,
                  icon: Icon(confirmed ? Icons.check_circle : Icons.check_circle_outline, size: 18),
                  label: Text(confirmed ? 'Confirmed' : 'Confirm what you saw'),
                  style: ElevatedButton.styleFrom(backgroundColor: confirmed ? scheme.secondary : null),
                ),
              ),
              const SizedBox(width: AppSpacing.s3),
              OutlinedButton.icon(
                onPressed: signedIn ? () => _showEvidenceSheet(context) : null,
                icon: const Icon(Icons.add_photo_alternate_outlined, size: 18),
                label: const Text('Evidence'),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.s3),
          Row(
            children: [
              TextButton.icon(
                onPressed: signedIn ? () => _act('react') : null,
                icon: Icon(
                    (viewer['reactions'] as List? ?? []).contains('UPVOTE')
                        ? Icons.thumb_up : Icons.thumb_up_outlined,
                    size: 16),
                label: const Text('Upvote'),
              ),
              TextButton.icon(
                onPressed: signedIn ? () => _act('repost') : null,
                icon: Icon(viewer['reposted'] == true ? Icons.repeat_on : Icons.repeat, size: 16),
                label: const Text('Repost'),
              ),
            ],
          ),
          const Divider(height: AppSpacing.s8),
          Text(
            '${counts['confirmations'] ?? 0} confirmations · ${counts['comments'] ?? 0} comments · ${counts['updates'] ?? 0} updates',
            style: AppTypography.meta.copyWith(color: scheme.onSurfaceVariant),
          ),
          const SizedBox(height: AppSpacing.s4),
          if (signedIn)
            _CommentComposer(onPost: _postComment)
          else
            Text('Sign in to confirm, react or discuss.', style: AppTypography.meta),
          const SizedBox(height: AppSpacing.s4),
          for (final c in _comments) _CommentTile(comment: c, rel: _rel),
          if (_comments.isEmpty)
            Text('No comments yet — share what you saw or know.', style: AppTypography.meta),
          if (_commentCursor != null)
            TextButton(
              onPressed: () async {
                final res = await AuthState.instance.call('GET',
                    '/v1/intel/${widget.intelId}/comments?cursor=$_commentCursor');
                if (res.ok && mounted) {
                  final data = res.data as Map<String, dynamic>;
                  setState(() {
                    _comments.addAll((data['items'] as List).cast<Map<String, dynamic>>());
                    _commentCursor = data['meta']?['nextCursor'] as String?;
                  });
                }
              },
              child: const Text('Load more comments'),
            ),
        ],
      ),
    );
  }

  void _showEvidenceSheet(BuildContext context) {
    showModalBottomSheet(
      context: context,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.s6),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Add supporting evidence', style: AppTypography.titleSection),
              const SizedBox(height: AppSpacing.s4),
              Text(
                'Attach a photo, video, or audio that supports this report. '
                'Your submission becomes part of the evidence trail.',
                style: AppTypography.bodySmall
                    .copyWith(color: Theme.of(ctx).colorScheme.onSurfaceVariant),
              ),
              const SizedBox(height: AppSpacing.s5),
              ElevatedButton.icon(
                onPressed: () => Navigator.of(ctx).pop(),
                icon: const Icon(Icons.add_a_photo_outlined),
                label: const Text('Attach media'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// "Why this status?" — lazy-loads the transparency explanation from the
/// API on first expand, plus an appeal affordance for signed-in users.
class _WhyStatus extends StatefulWidget {
  const _WhyStatus({required this.intelId, required this.signedIn});
  final String intelId;
  final bool signedIn;

  @override
  State<_WhyStatus> createState() => _WhyStatusState();
}

class _WhyStatusState extends State<_WhyStatus> {
  bool _open = false;
  bool _loading = false;
  Map<String, dynamic>? _data;

  Future<void> _toggle() async {
    setState(() => _open = !_open);
    if (_open && _data == null && !_loading) {
      setState(() => _loading = true);
      final res = await AuthState.instance
          .call('GET', '/v1/verification/reports/${widget.intelId}/explain');
      if (!mounted) return;
      setState(() {
        _loading = false;
        if (res.ok) _data = res.data as Map<String, dynamic>;
      });
    }
  }

  Future<void> _appeal() async {
    final reason = await showDialog<String>(
      context: context,
      builder: (ctx) {
        final ctrl = TextEditingController();
        return AlertDialog(
          title: const Text('Appeal this status'),
          content: TextField(
            controller: ctrl,
            maxLines: 3,
            decoration: const InputDecoration(
              hintText: 'Why should a reviewer take another look?',
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Cancel')),
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(ctrl.text.trim()),
              child: const Text('File appeal'),
            ),
          ],
        );
      },
    );
    if (reason == null || reason.isEmpty) return;
    final res = await AuthState.instance.call(
      'POST', '/v1/verification/reports/${widget.intelId}/appeal',
      body: {'reason': reason},
    );
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(res.ok ? 'Appeal filed — a reviewer will take a second look' : (res.error ?? 'Appeal failed')),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        TextButton.icon(
          onPressed: _toggle,
          icon: Icon(_open ? Icons.expand_less : Icons.expand_more, size: 16),
          label: const Text('Why this status?'),
        ),
        if (_open)
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(AppSpacing.s4),
            decoration: BoxDecoration(
              color: scheme.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
            ),
            child: _loading
                ? const Text('Loading…')
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      for (final reason in (_data?['reasons'] as List? ?? []))
                        Padding(
                          padding: const EdgeInsets.only(bottom: 4),
                          child: Text('$reason', style: AppTypography.bodySmall),
                        ),
                      if (_data?['note'] != null)
                        Text(
                          _data!['note'] as String,
                          style: AppTypography.meta.copyWith(fontStyle: FontStyle.italic),
                        ),
                      if (widget.signedIn)
                        TextButton(onPressed: _appeal, child: const Text('Appeal this status')),
                    ],
                  ),
          ),
      ],
    );
  }
}

class _CommentTile extends StatelessWidget {
  const _CommentTile({required this.comment, required this.rel});

  final Map<String, dynamic> comment;
  final String Function(String?) rel;

  @override
  Widget build(BuildContext context) {
    final author = comment['author'] as Map? ?? {};
    final name = (author['profile'] as Map?)?['displayName'] ?? '@${author['handle']}';
    final replies = (comment['replies'] as List?) ?? [];
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.s3),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('$name · ${rel(comment['createdAt'] as String?)}', style: AppTypography.meta),
          Text((comment['body'] ?? '') as String, style: AppTypography.bodySmall),
          for (final rep in replies)
            Padding(
              padding: const EdgeInsets.only(left: AppSpacing.s5, top: AppSpacing.s2),
              child: Text(
                '${((rep['author'] as Map?)?['profile'] as Map?)?['displayName'] ?? '@${rep['author']?['handle']}'}: ${rep['body']}',
                style: AppTypography.bodySmall,
              ),
            ),
        ],
      ),
    );
  }
}

class _CommentComposer extends StatefulWidget {
  const _CommentComposer({required this.onPost});

  final Future<void> Function(String body, {String? parentId}) onPost;

  @override
  State<_CommentComposer> createState() => _CommentComposerState();
}

class _CommentComposerState extends State<_CommentComposer> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(
          child: TextField(
            controller: _controller,
            decoration: const InputDecoration(hintText: 'Add a comment…'),
          ),
        ),
        IconButton(
          icon: const Icon(Icons.send),
          onPressed: () {
            final body = _controller.text.trim();
            if (body.isEmpty) return;
            _controller.clear();
            widget.onPost(body);
          },
        ),
      ],
    );
  }
}

/// Intel timeline — chronological revision + verification history.
class IntelTimelineScreen extends StatelessWidget {
  const IntelTimelineScreen({super.key, required this.intelId});

  final String intelId;

  @override
  Widget build(BuildContext context) {
    final events = [
      ('now', 'Verified — 48 community confirmations', 'verified'),
      ('14:38', 'Third independent source attached', 'corroborated'),
      ('14:20', 'Evidence added — photo, PU 12-04', 'corroborated'),
      ('14:05', 'Report published', 'unverified'),
    ];
    return ScreenScaffold(
      title: 'Timeline',
      child: ListView.separated(
        padding: const EdgeInsets.all(AppSpacing.s5),
        itemCount: events.length,
        separatorBuilder: (_, __) => const SizedBox(height: AppSpacing.s4),
        itemBuilder: (context, i) {
          final (time, label, status) = events[i];
          final color = context.verificationColors[status] ??
              Theme.of(context).colorScheme.onSurfaceVariant;
          return Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(Icons.circle, size: 10, color: color),
              const SizedBox(width: AppSpacing.s4),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(label, style: AppTypography.bodySmall),
                    Text(time, style: AppTypography.caption.copyWith(color: color)),
                  ],
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}
