import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;
import 'package:video_player/video_player.dart';

import '../app/api.dart';
import '../app/offline.dart';
import '../app/prefs.dart';
import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/theme.dart';
import '../design_system/plain.dart';
import '../design_system/motion.dart';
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

  /// Misclick guard — confirm and upvote arm on first tap and only commit on
  /// a deliberate second tap inside a short window; anything else disarms.
  String? _armed; // 'confirm' | 'upvote'
  Timer? _armTimer;

  void _armOr(String act, VoidCallback run) {
    if (_armed == act) {
      _armTimer?.cancel();
      setState(() => _armed = null);
      run();
      return;
    }
    _armTimer?.cancel();
    setState(() => _armed = act);
    _armTimer = Timer(const Duration(seconds: 3), () {
      if (mounted) setState(() => _armed = null);
    });
  }

  @override
  void initState() {
    super.initState();
    UserPrefs.instance.markExplored('verification');
    _load();
  }

  @override
  void dispose() {
    _armTimer?.cancel();
    super.dispose();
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
      if (!active) OiHaptics.select();
      apply(() => viewer['reactions'] = active ? <dynamic>[] : ['UPVOTE']);
      final r = await AuthState.instance
          .call(active ? 'DELETE' : 'PUT', '/v1/intel/$id/reactions/UPVOTE');
      if (!r.ok && mounted) setState(() => report.addAll(snapshot));
    } else if (action == 'bookmark' || action == 'repost') {
      final key = '${action}ed';
      final was = viewer[key] == true;
      if (!was) OiHaptics.success();
      apply(() => viewer[key] = !was);
      if (action == 'bookmark' && !was && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          content: Text('Saved — find it in Collections.'),
          behavior: SnackBarBehavior.floating,
          duration: Duration(seconds: 2),
        ));
      }
      final r = await AuthState.instance
          .call(was ? 'DELETE' : 'POST', '/v1/intel/$id/$action');
      if (!r.ok && mounted) setState(() => report.addAll(snapshot));
    } else if (action == 'confirm' && viewer['confirmed'] != true) {
      OiHaptics.success();
      apply(() => viewer['confirmed'] = true);
      final r = await AuthState.instance
          .call('POST', '/v1/verification/reports/$id/confirm');
      if (r.ok && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          content: Text('Confirmed — thanks for adding your sighting.'),
          behavior: SnackBarBehavior.floating,
          duration: Duration(seconds: 2),
        ));
      }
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

  /// Inline reply — nests under its parent in the loaded tree.
  Future<bool> _postReply(String parentId, String body) async {
    final r = await AuthState.instance.call('POST', '/v1/intel/${widget.intelId}/comments',
        body: {'body': body, 'parentId': parentId});
    if (!mounted) return false;
    if (!r.ok) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(r.error ?? 'Reply failed')));
      return false;
    }
    setState(() {
      Map<String, dynamic> attach(Map<String, dynamic> c) {
        if (c['id'] == parentId) {
          final replies = ((c['replies'] as List?) ?? const [])
              .cast<Map<String, dynamic>>();
          return {
            ...c,
            'replies': [...replies, r.data],
            'replyCount': ((c['replyCount'] as int?) ??
                    ((c['_count'] as Map?)?['replies'] as int?) ??
                    0) +
                1,
          };
        }
        final kids = ((c['replies'] as List?) ?? const [])
            .cast<Map<String, dynamic>>();
        return {...c, 'replies': kids.map(attach).toList()};
      }

      for (var i = 0; i < _comments.length; i++) {
        _comments[i] = attach(_comments[i]);
      }
    });
    return true;
  }

  /// Optimistic comment-reaction toggle — PUT sets, DELETE removes.
  Future<void> _reactComment(String commentId, String kind) async {
    Map<String, dynamic>? find(Map<String, dynamic> c) {
      if (c['id'] == commentId) return c;
      for (final k in ((c['replies'] as List?) ?? const [])
          .cast<Map<String, dynamic>>()) {
        final f = find(k);
        if (f != null) return f;
      }
      return null;
    }

    Map<String, dynamic>? target;
    for (final c in _comments) {
      target = find(c);
      if (target != null) break;
    }
    final active = (((target)?['viewerReactions'] as List?) ?? const [])
        .contains(kind);
    if (!active) OiHaptics.select();
    final r = await AuthState.instance.call(
      active ? 'DELETE' : 'PUT',
      '/v1/comments/$commentId/reactions/$kind',
    );
    if (!r.ok || !mounted) return;
    setState(() {
      Map<String, dynamic> apply(Map<String, dynamic> c) {
        if (c['id'] == commentId) {
          final mine = ((c['viewerReactions'] as List?) ?? const [])
              .cast<String>()
              .toSet();
          final counts = Map<String, int>.from(
              ((c['reactionCounts'] as Map?) ?? const {})
                  .map((k, v) => MapEntry(k as String, (v as num).toInt())));
          if (active) {
            mine.remove(kind);
            counts[kind] = (counts[kind] ?? 1) - 1;
          } else {
            mine.add(kind);
            counts[kind] = (counts[kind] ?? 0) + 1;
          }
          return {
            ...c,
            'viewerReactions': mine.toList(),
            'reactionCounts': counts,
          };
        }
        final kids = ((c['replies'] as List?) ?? const [])
            .cast<Map<String, dynamic>>();
        return {...c, 'replies': kids.map(apply).toList()};
      }

      for (var i = 0; i < _comments.length; i++) {
        _comments[i] = apply(_comments[i]);
      }
    });
  }

  Future<void> _share() async {
    final ref = _report?['publicRef'] ?? widget.intelId;
    await Clipboard.setData(ClipboardData(text: '/intel/$ref'));
    if (mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('Share link copied')));
    }
  }

  Future<void> _reportContent() {
    return showReportSheet(
      context,
      path: '/v1/intel/${widget.intelId}/report',
      subject: "Report this report — tell moderators what's wrong.",
    );
  }

  Future<void> _reportComment(String commentId) {
    return showReportSheet(
      context,
      path: '/v1/comments/$commentId/report',
      subject: 'Report this comment — moderators will review it.',
    );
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
    final evidence = ((r['evidence'] as List?) ?? const [])
        .whereType<Map<String, dynamic>>()
        .toList();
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
          GestureDetector(
            onTap: author?['handle'] != null
                ? () => context.push('/user/${author!['handle']}')
                : null,
            child: Text(
              '${author == null ? 'Anonymous report' : ((author['profile'] as Map?)?['displayName'] ?? '@${author['handle']}')}'
              ' · ${_rel((r['publishedAt'] ?? r['createdAt']) as String?)} · ${r['publicRef']}',
              style: AppTypography.meta.copyWith(
                color: author != null ? scheme.primary : scheme.onSurfaceVariant,
              ),
            ),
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
          if (evidence.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.s5),
            Text('Evidence trail', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s3),
            SizedBox(
              height: 110,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                itemCount: evidence.length,
                separatorBuilder: (_, __) => const SizedBox(width: AppSpacing.s3),
                itemBuilder: (_, i) => _EvidenceTile(ev: evidence[i], rel: _rel),
              ),
            ),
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
                  onPressed: signedIn && !confirmed
                      ? () => _armOr('confirm', () => _act('confirm'))
                      : null,
                  icon: Icon(confirmed ? Icons.check_circle : Icons.check_circle_outline, size: 18),
                  label: Text(_armed == 'confirm'
                      ? 'Tap again to confirm'
                      : confirmed ? 'Confirmed' : 'Confirm what you saw'),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: confirmed ? scheme.secondary : null,
                    side: _armed == 'confirm'
                        ? BorderSide(color: scheme.primary, width: 2)
                        : null,
                  ),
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
                onPressed: signedIn ? () => _armOr('upvote', () => _act('react')) : null,
                icon: Icon(
                    (viewer['reactions'] as List? ?? []).contains('UPVOTE')
                        ? Icons.thumb_up : Icons.thumb_up_outlined,
                    size: 16),
                label: Text(_armed == 'upvote' ? 'Tap again to upvote' : 'Upvote'),
                style: _armed == 'upvote'
                    ? TextButton.styleFrom(foregroundColor: scheme.primary)
                    : null,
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
          for (final c in _comments)
            _CommentTile(
              comment: c,
              rel: _rel,
              signedIn: signedIn,
              onPostReply: (parentId, body) => _postReply(parentId, body),
              onReact: _reactComment,
              onReport: signedIn ? _reportComment : null,
            ),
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
      isScrollControlled: true,
      builder: (ctx) => _EvidenceSheet(
        reportId: widget.intelId,
        onDone: () {
          Navigator.of(ctx).pop();
          _load(); // refresh so the new item lands in the trail
        },
      ),
    );
  }
}

String? _evidenceMime(PlatformFile f) {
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

/// Evidence tile — thumbnail for images, kind icon otherwise; status chip on
/// top, "private" chip when the uploader kept it out of public view.
class _EvidenceTile extends StatelessWidget {
  const _EvidenceTile({required this.ev, required this.rel});
  final Map<String, dynamic> ev;
  final String Function(String?) rel;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final kind = ev['kind'] as String? ?? 'IMAGE';
    final url = ev['url'] as String? ?? '';
    final accepted = ev['status'] == 'ACCEPTED';
    final private = ev['publicView'] == false;

    final inner = kind == 'IMAGE'
        ? Image.network(url, fit: BoxFit.cover,
            errorBuilder: (_, __, ___) => const Icon(Icons.broken_image_outlined))
        : Center(
            child: Icon(
              kind == 'VIDEO' ? Icons.play_circle_outline : Icons.graphic_eq,
              size: 34, color: scheme.onSurfaceVariant,
            ),
          );

    return GestureDetector(
      onTap: () => _EvidenceViewer.open(context, ev, rel),
      child: Container(
        width: 148,
        decoration: BoxDecoration(
          color: scheme.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
          border: Border.all(color: scheme.outlineVariant),
        ),
        clipBehavior: Clip.antiAlias,
        child: Stack(
          fit: StackFit.expand,
          children: [
            inner,
            Positioned(
              top: 6, left: 6,
              child: _EvChip(
                icon: accepted ? Icons.verified_outlined : Icons.schedule,
                label: accepted ? 'Reviewed' : 'Pending',
                color: accepted ? scheme.primary : null,
              ),
            ),
            if (private)
              const Positioned(
                bottom: 6, left: 6,
                child: _EvChip(icon: Icons.lock_outline, label: 'Private'),
              ),
          ],
        ),
      ),
    );
  }
}

class _EvChip extends StatelessWidget {
  const _EvChip({required this.icon, required this.label, this.color});
  final IconData icon;
  final String label;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final fg = color ?? Colors.white;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: .55),
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 10, color: fg),
        const SizedBox(width: 3),
        Text(label, style: TextStyle(color: fg, fontSize: 9.5, fontWeight: FontWeight.w700)),
      ]),
    );
  }
}

/// Full-screen evidence viewer — image zoom, inline video/audio playback.
class _EvidenceViewer extends StatelessWidget {
  const _EvidenceViewer({required this.ev, required this.rel});
  final Map<String, dynamic> ev;
  final String Function(String?) rel;

  static void open(BuildContext context, Map<String, dynamic> ev, String Function(String?) rel) {
    showDialog(
      context: context,
      builder: (_) => Dialog.fullscreen(
        backgroundColor: Colors.black,
        child: _EvidenceViewer(ev: ev, rel: rel),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final kind = ev['kind'] as String? ?? 'IMAGE';
    final url = ev['url'] as String? ?? '';
    final note = ev['note'] as String?;
    return SafeArea(
      child: Stack(
        fit: StackFit.expand,
        children: [
          Center(
            child: switch (kind) {
              'IMAGE' => InteractiveViewer(
                  maxScale: 5,
                  child: Image.network(url, fit: BoxFit.contain,
                      errorBuilder: (_, __, ___) => const Icon(Icons.broken_image_outlined, color: Colors.white54, size: 48)),
                ),
              'VIDEO' => _EvidencePlayer(url: url),
              'AUDIO' => _EvidencePlayer(url: url, audioOnly: true),
              _ => const Icon(Icons.insert_drive_file_outlined, color: Colors.white54, size: 48),
            },
          ),
          Positioned(
            top: 8, right: 8,
            child: IconButton(
              icon: const Icon(Icons.close, color: Colors.white),
              onPressed: () => Navigator.of(context).pop(),
            ),
          ),
          Positioned(
            left: 16, right: 16, bottom: 16,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                if (note != null && note.isNotEmpty)
                  Text(note, style: const TextStyle(color: Colors.white, fontSize: 14)),
                const SizedBox(height: 4),
                Text(
                  '${ev['status'] == 'ACCEPTED' ? 'Reviewed by the verification team' : 'Under review'} · ${rel(ev['createdAt'] as String?)}'
                  '${ev['publicView'] == false ? ' · visible only to you and reviewers' : ''}',
                  style: const TextStyle(color: Colors.white54, fontSize: 12),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Minimal inline player for evidence video/audio (video_player dep already
/// powers clips — audio files play through it fine).
class _EvidencePlayer extends StatefulWidget {
  const _EvidencePlayer({required this.url, this.audioOnly = false});
  final String url;
  final bool audioOnly;

  @override
  State<_EvidencePlayer> createState() => _EvidencePlayerState();
}

class _EvidencePlayerState extends State<_EvidencePlayer> {
  late final VideoPlayerController _c;
  bool _ready = false;

  @override
  void initState() {
    super.initState();
    _c = VideoPlayerController.networkUrl(Uri.parse(widget.url));
    _c.initialize().then((_) {
      if (!mounted) return;
      setState(() => _ready = true);
      _c.play();
    });
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!_ready) {
      return const CircularProgressIndicator();
    }
    final toggle = IconButton(
      iconSize: 36,
      color: Colors.white,
      icon: Icon(_c.value.isPlaying ? Icons.pause_circle : Icons.play_circle),
      onPressed: () => setState(() => _c.value.isPlaying ? _c.pause() : _c.play()),
    );
    if (widget.audioOnly) {
      return Column(mainAxisSize: MainAxisSize.min, children: [
        const Icon(Icons.graphic_eq, color: Colors.white70, size: 56),
        toggle,
        SizedBox(
          width: 280,
          child: VideoProgressIndicator(_c, allowScrubbing: true),
        ),
      ]);
    }
    return Column(mainAxisSize: MainAxisSize.min, children: [
      AspectRatio(aspectRatio: _c.value.aspectRatio, child: VideoPlayer(_c)),
      Row(mainAxisAlignment: MainAxisAlignment.center, children: [
        toggle,
        SizedBox(width: 200, child: VideoProgressIndicator(_c, allowScrubbing: true)),
      ]),
    ]);
  }
}

/// Evidence submit sheet — pick a file, optional note, public-view consent,
/// then presigned PUT + submit through the evidence endpoints.
class _EvidenceSheet extends StatefulWidget {
  const _EvidenceSheet({required this.reportId, required this.onDone});
  final String reportId;
  final VoidCallback onDone;

  @override
  State<_EvidenceSheet> createState() => _EvidenceSheetState();
}

class _EvidenceSheetState extends State<_EvidenceSheet> {
  PlatformFile? _file;
  final _note = TextEditingController();
  bool _allowPublic = true;
  bool _busy = false;
  String _stage = '';
  String? _error;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _pick() async {
    final picked = await FilePicker.pickFiles(type: FileType.media, withData: true);
    if (picked == null || picked.files.isEmpty) return;
    setState(() {
      _file = picked.files.first;
      _error = null;
    });
  }

  Future<void> _submit() async {
    final f = _file;
    if (f == null || _busy) return;
    final mime = _evidenceMime(f);
    if (mime == null || f.bytes == null) {
      return setState(() => _error = 'Unsupported file type — pick a photo, video or audio file.');
    }
    final kind = mime.startsWith('image/')
        ? 'IMAGE'
        : mime.startsWith('video/')
            ? 'VIDEO'
            : 'AUDIO';
    setState(() {
      _busy = true;
      _error = null;
      _stage = 'Preparing upload…';
    });

    final sign = await AuthState.instance.call(
      'POST', '/v1/evidence/reports/${widget.reportId}/sign',
      body: {'kind': kind, 'contentType': mime, 'byteSize': f.size},
    );
    if (!sign.ok) {
      return setState(() {
        _busy = false;
        _error = sign.error ?? 'Could not prepare the upload';
      });
    }
    setState(() => _stage = 'Uploading…');
    final put = await http.put(
      Uri.parse(sign.data?['url'] as String),
      headers: Map<String, String>.from(sign.data?['headers'] as Map? ?? {}),
      body: f.bytes,
    );
    if (put.statusCode >= 400) {
      return setState(() {
        _busy = false;
        _error = 'Upload failed (${put.statusCode}) — try again';
      });
    }
    setState(() => _stage = 'Filing evidence…');
    final res = await AuthState.instance.call(
      'POST', '/v1/evidence/reports/${widget.reportId}',
      body: {
        'kind': kind,
        'url': sign.data?['publicUrl'],
        'storageKey': sign.data?['storageKey'],
        'mimeType': mime,
        'byteSize': f.size,
        if (_note.text.trim().isNotEmpty) 'note': _note.text.trim(),
        'allowPublicView': _allowPublic,
      },
    );
    if (!mounted) return;
    if (!res.ok) {
      return setState(() {
        _busy = false;
        _error = res.error ?? 'Evidence could not be filed';
      });
    }
    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
      content: Text('Evidence filed — it joins the review trail.'),
      behavior: SnackBarBehavior.floating,
      duration: Duration(seconds: 2),
    ));
    widget.onDone();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: EdgeInsets.only(
        left: AppSpacing.s6, right: AppSpacing.s6,
        top: AppSpacing.s6,
        bottom: AppSpacing.s6 + MediaQuery.of(context).viewInsets.bottom,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Add supporting evidence', style: AppTypography.titleSection),
          const SizedBox(height: AppSpacing.s3),
          Text(
            'Attach a photo, video, or audio that supports this report. '
            'Your submission becomes part of the evidence trail.',
            style: AppTypography.bodySmall
                .copyWith(color: scheme.onSurfaceVariant),
          ),
          const SizedBox(height: AppSpacing.s4),
          OutlinedButton.icon(
            onPressed: _busy ? null : _pick,
            icon: Icon(_file == null ? Icons.add_photo_alternate_outlined : Icons.check_circle_outline),
            label: Text(_file == null ? 'Choose media' : _file!.name,
                overflow: TextOverflow.ellipsis),
          ),
          const SizedBox(height: AppSpacing.s4),
          TextField(
            controller: _note,
            enabled: !_busy,
            maxLength: 500,
            maxLines: 2,
            decoration: const InputDecoration(
              hintText: 'What does it show? (optional)',
              counterText: '',
            ),
          ),
          InkWell(
            onTap: _busy ? null : () => setState(() => _allowPublic = !_allowPublic),
            borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: AppSpacing.s2),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Checkbox(
                    value: _allowPublic,
                    onChanged: _busy ? null : (v) => setState(() => _allowPublic = v ?? true),
                  ),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Allow the public to view this evidence',
                            style: AppTypography.bodySmall.copyWith(fontWeight: FontWeight.w600)),
                        Text(
                          'Untick to keep it visible only to you and our reviewers.',
                          style: AppTypography.meta
                              .copyWith(color: scheme.onSurfaceVariant),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          if (_error != null) ...[
            const SizedBox(height: AppSpacing.s3),
            Text(_error!, style: AppTypography.bodySmall.copyWith(color: scheme.error)),
          ],
          const SizedBox(height: AppSpacing.s5),
          ElevatedButton.icon(
            onPressed: _file != null && !_busy ? _submit : null,
            icon: _busy
                ? const SizedBox(
                    width: 16, height: 16,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.upload_outlined, size: 18),
            label: Text(_busy ? _stage : 'Submit evidence'),
          ),
        ],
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

class _CommentTile extends StatefulWidget {
  const _CommentTile({
    required this.comment,
    required this.rel,
    required this.signedIn,
    this.onPostReply,
    this.onReact,
    this.onReport,
    this.depth = 0,
  });

  final Map<String, dynamic> comment;
  final String Function(String?) rel;
  final bool signedIn;
  final Future<bool> Function(String parentId, String body)? onPostReply;
  final Future<void> Function(String commentId, String kind)? onReact;
  final void Function(String commentId)? onReport;
  final int depth;

  @override
  State<_CommentTile> createState() => _CommentTileState();
}

class _CommentTileState extends State<_CommentTile> {
  static const _kinds = [
    ('UPVOTE', Icons.arrow_upward_rounded, 'Upvote'),
    ('SUPPORT', Icons.favorite_border_rounded, 'Support'),
    ('INSIGHTFUL', Icons.lightbulb_outline_rounded, 'Insightful'),
    ('URGENT', Icons.priority_high_rounded, 'Urgent'),
  ];

  bool _replyOpen = false;
  bool _busy = false;
  final _replyCtl = TextEditingController();

  @override
  void dispose() {
    _replyCtl.dispose();
    super.dispose();
  }

  Future<void> _sendReply() async {
    final body = _replyCtl.text.trim();
    if (body.isEmpty || _busy || widget.onPostReply == null) return;
    setState(() => _busy = true);
    final ok = await widget.onPostReply!(widget.comment['id'] as String, body);
    if (mounted) {
      setState(() {
        _busy = false;
        if (ok) {
          _replyOpen = false;
          _replyCtl.clear();
        }
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.comment;
    final author = c['author'] as Map? ?? {};
    final name = (author['profile'] as Map?)?['displayName'] ?? '@${author['handle']}';
    final counts = (c['reactionCounts'] as Map?) ?? const {};
    final mine = ((c['viewerReactions'] as List?) ?? const []).cast<String>().toSet();
    final replies = ((c['replies'] as List?) ?? const []).cast<Map<String, dynamic>>();
    final replyCount = (c['replyCount'] as num?)?.toInt() ??
        ((c['_count'] as Map?)?['replies'] as num?)?.toInt() ??
        replies.length;
    return Padding(
      padding: EdgeInsets.only(
        left: widget.depth > 0 ? AppSpacing.s5 : 0,
        top: AppSpacing.s3,
        bottom: AppSpacing.s1,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          GestureDetector(
            onTap: author['handle'] != null
                ? () => context.push('/user/${author['handle']}')
                : null,
            child: Text('$name · ${widget.rel(c['createdAt'] as String?)}',
                style: AppTypography.meta),
          ),
          Text((c['body'] ?? '') as String, style: AppTypography.bodySmall),
          const SizedBox(height: AppSpacing.s2),
          Wrap(
            spacing: AppSpacing.s2,
            runSpacing: AppSpacing.s2,
            children: [
              for (final (kind, icon, label) in _kinds)
                _ReactionChip(
                  icon: icon,
                  label: label,
                  count: (counts[kind] as num?)?.toInt() ?? 0,
                  active: mine.contains(kind),
                  enabled: widget.signedIn,
                  onTap: widget.onReact == null
                      ? null
                      : () => widget.onReact!(c['id'] as String, kind),
                ),
              if (widget.onPostReply != null)
                _ReactionChip(
                  icon: Icons.reply_rounded,
                  label: replyCount > 0 ? 'Reply · $replyCount' : 'Reply',
                  count: 0,
                  active: _replyOpen,
                  enabled: true,
                  onTap: () => setState(() => _replyOpen = !_replyOpen),
                ),
              if (widget.onReport != null)
                _ReactionChip(
                  icon: Icons.flag_outlined,
                  label: 'Report',
                  count: 0,
                  active: false,
                  enabled: widget.signedIn,
                  onTap: () => widget.onReport!(c['id'] as String),
                ),
            ],
          ),
          if (_replyOpen)
            Padding(
              padding: const EdgeInsets.only(top: AppSpacing.s3),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Expanded(
                    child: TextField(
                      controller: _replyCtl,
                      minLines: 1,
                      maxLines: 4,
                      autofocus: true,
                      textInputAction: TextInputAction.send,
                      onSubmitted: (_) => _sendReply(),
                      decoration: const InputDecoration(
                        hintText: 'Write a reply…',
                        isDense: true,
                      ),
                    ),
                  ),
                  IconButton(
                    icon: _busy
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.send, size: 18),
                    onPressed: _busy ? null : _sendReply,
                  ),
                ],
              ),
            ),
          for (final k in replies)
            _CommentTile(
              comment: k,
              rel: widget.rel,
              signedIn: widget.signedIn,
              onPostReply: widget.onPostReply,
              onReact: widget.onReact,
              onReport: widget.onReport,
              depth: widget.depth + 1,
            ),
        ],
      ),
    );
  }
}

class _ReactionChip extends StatelessWidget {
  const _ReactionChip({
    required this.icon,
    required this.label,
    required this.count,
    required this.active,
    required this.enabled,
    this.onTap,
  });

  final IconData icon;
  final String label;
  final int count;
  final bool active;
  final bool enabled;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final fg = active ? scheme.primary : scheme.onSurfaceVariant;
    return InkWell(
      onTap: enabled ? onTap : null,
      borderRadius: BorderRadius.circular(999),
      child: Opacity(
        opacity: enabled ? 1 : 0.45,
        child: Container(
          padding: const EdgeInsets.symmetric(
              horizontal: AppSpacing.s2, vertical: 4),
          decoration: BoxDecoration(
            color: active
                ? scheme.primary.withValues(alpha: 0.14)
                : scheme.surfaceContainerHighest.withValues(alpha: 0.5),
            borderRadius: BorderRadius.circular(999),
            border: Border.all(
              color: active
                  ? scheme.primary.withValues(alpha: 0.45)
                  : Colors.transparent,
            ),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 13, color: fg),
              const SizedBox(width: 4),
              Text(count > 0 ? '$label $count' : label,
                  style: AppTypography.caption.copyWith(color: fg)),
            ],
          ),
        ),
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
