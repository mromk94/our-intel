import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:video_player/video_player.dart';

import '../app/api.dart';
import '../app/net.dart';
import '../app/perf.dart';
import '../app/prefs.dart';
import '../app/router.dart';
import '../design_system/components.dart';
import '../design_system/tokens.dart';

String _relTimeClip(String? iso) {
  if (iso == null || iso.isEmpty) return '';
  final at = DateTime.tryParse(iso);
  if (at == null) return '';
  final s = DateTime.now().difference(at).inSeconds.clamp(0, 1 << 31);
  if (s < 60) return '${s}s';
  if (s < 3600) return '${s ~/ 60}m';
  if (s < 86400) return '${s ~/ 3600}h';
  return '${s ~/ 86400}d';
}

String _fmtCount(num? n) {
  final v = (n ?? 0).toInt();
  if (v >= 1000000) return '${(v / 1000000).toStringAsFixed(1)}M';
  if (v >= 1000) return '${(v / 1000).toStringAsFixed(1)}K';
  return '$v';
}

/// Pick the best rendition for a phone screen — prefer ≤720p mp4; on a
/// constrained link or a lite device profile, take the smallest rendition.
String? _streamUrl(Map<String, dynamic> clip) {
  final stream = clip['stream'] as Map<String, dynamic>?;
  if (stream == null) return null;
  final rends = (stream['renditions'] as List?)?.cast<Map<String, dynamic>>() ?? [];
  final eligible = rends
      .where((r) => r['url'] is String && (r['height'] as num? ?? 0) > 0)
      .toList()
    ..sort((a, b) =>
        (a['height'] as num? ?? 0).compareTo(b['height'] as num? ?? 0));
  if (eligible.isEmpty) return stream['url'] as String?;
  if (NetMonitor.instance.constrained || PerfMonitor.instance.isLite) {
    return eligible.first['url'] as String;
  }
  final hd = eligible.lastWhere(
    (r) => (r['height'] as num? ?? 0) <= 720,
    orElse: () => eligible.first,
  );
  return hd['url'] as String;
}

/// Intel Clips — vertical clip-video feed (Prompt 16).
///
/// Full-screen snap-scroll playback backed by GET /v1/clips. Autoplays the
/// visible page, pauses on swipe, tracks views with watch-time, and reuses
/// the standard intel interaction endpoints (reactions, repost, bookmark,
/// comments, report) — clips ARE intel reports.
class ClipsScreen extends StatefulWidget {
  const ClipsScreen({super.key, this.initialId});

  /// Optional deep-link target — jumps straight to this clip.
  final String? initialId;

  @override
  State<ClipsScreen> createState() => _ClipsScreenState();
}

class _ClipsScreenState extends State<ClipsScreen> {
  final _page = PageController();
  final List<Map<String, dynamic>> _items = [];
  String? _cursor;
  bool _loading = true;
  String? _error;
  int _index = 0;
  bool _muted = false;
  bool _fetching = false;

  /// Controllers keyed by list index; kept one ahead/behind for smooth swipes.
  final Map<int, VideoPlayerController> _controllers = {};

  @override
  void initState() {
    super.initState();
    UserPrefs.instance.markExplored('clips');
    SystemChrome.setSystemUIOverlayStyle(SystemUiOverlayStyle.light);
    _load();
  }

  @override
  void dispose() {
    for (final c in _controllers.values) {
      c.dispose();
    }
    _page.dispose();
    super.dispose();
  }

  Future<void> _load({String? cursor}) async {
    if (_fetching) return;
    _fetching = true;
    var path = '/v1/clips?limit=10';
    if (cursor != null) path += '&cursor=$cursor';
    final res = await AuthState.instance.call('GET', path);
    _fetching = false;
    if (!mounted) return;
    if (!res.ok) {
      setState(() {
        _loading = false;
        _error = res.error;
      });
      return;
    }
    final items = (res.data?['items'] as List?)
            ?.whereType<Map<String, dynamic>>()
            .toList() ??
        [];
    setState(() {
      _items.addAll(items);
      _cursor = res.data?['nextCursor'] as String?;
      _loading = false;
      _error = null;
    });
    if (_items.isNotEmpty) _ensureController(_index);
  }

  /// Under constrained connections, lite devices, or a "never"/"wifi"
  /// autoplay pref (P13), video waits for an explicit tap — [force] is
  /// set by that tap.
  void _ensureController(int i, {bool force = false}) {
    if (!force) {
      final autoplay = UserPrefs.instance.autoplay;
      if (autoplay == 'never' || PerfMonitor.instance.isLite) return;
      if (autoplay != 'always' && NetMonitor.instance.constrained) return;
    }
    if (i < 0 || i >= _items.length || _controllers.containsKey(i)) return;
    final url = _streamUrl(_items[i]);
    if (url == null) return;
    final c = VideoPlayerController.networkUrl(Uri.parse(url));
    _controllers[i] = c;
    c.initialize().then((_) {
      if (!mounted) return;
      c.setLooping(true);
      c.setVolume(_muted || i != _index ? 0 : 1);
      setState(() {});
      if (i == _index) {
        c.play();
        _trackView(i);
      }
    });
  }

  void _onPageChanged(int i) {
    // Flush accumulated watch time on the outgoing slide.
    if (_viewStarted != null && _index < _items.length) {
      final id = _items[_index]['id'] as String?;
      final watchMs = DateTime.now().difference(_viewStarted!).inMilliseconds;
      if (id != null && watchMs > 0) {
        unawaited(AuthState.instance
            .call('POST', '/v1/clips/$id/view', body: {'watchMs': watchMs}));
      }
    }
    _controllers[_index]?.pause();
    _controllers[_index]?.setVolume(0);
    setState(() => _index = i);
    _ensureController(i);
    _ensureController(i + 1);
    final c = _controllers[i];
    if (c != null && c.value.isInitialized) {
      c.setVolume(_muted ? 0 : 1);
      c.play();
      _trackView(i);
    }
    // Prefetch the next page approaching the end — once the feed exhausts,
    // the cursor is null and the rail loops seamlessly onto the newest clips.
    if (i >= _items.length - 3) _load(cursor: _cursor);
    // Dispose controllers far behind.
    for (final k in _controllers.keys.toList()) {
      if (k < i - 1) _controllers.remove(k)?.dispose();
    }
  }

  DateTime? _viewStarted;
  void _trackView(int i) {
    _viewStarted = DateTime.now();
    final id = _items[i]['id'] as String?;
    if (id == null) return;
    unawaited(AuthState.instance.call('POST', '/v1/clips/$id/view'));
  }

  void _toggleMute() {
    setState(() => _muted = !_muted);
    _controllers[_index]?.setVolume(_muted ? 0 : 1);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      extendBodyBehindAppBar: true,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        title: const Text('Clips', style: TextStyle(color: Colors.white)),
        iconTheme: const IconThemeData(color: Colors.white),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? _ErrorState(message: _error!, onRetry: () {
                  setState(() {
                    _loading = true;
                    _error = null;
                  });
                  _load();
                })
              : _items.isEmpty
                  ? const _EmptyClips()
                  : PageView.builder(
                      controller: _page,
                      scrollDirection: Axis.vertical,
                      onPageChanged: _onPageChanged,
                      itemCount: _items.length,
                      itemBuilder: (context, i) => _ClipSlide(
                        clip: _items[i],
                        controller: _controllers[i],
                        active: i == _index,
                        muted: _muted,
                        onToggleMute: _toggleMute,
                        onRequestLoad: () => _ensureController(i, force: true),
                      ),
                    ),
    );
  }
}

class _ClipSlide extends StatefulWidget {
  const _ClipSlide({
    required this.clip,
    required this.controller,
    required this.active,
    required this.muted,
    required this.onToggleMute,
    this.onRequestLoad,
  });

  final Map<String, dynamic> clip;
  final VideoPlayerController? controller;
  final bool active;
  final bool muted;
  final VoidCallback onToggleMute;
  final VoidCallback? onRequestLoad;

  @override
  State<_ClipSlide> createState() => _ClipSlideState();
}

class _ClipSlideState extends State<_ClipSlide> {
  bool _paused = false;
  bool _confirmArmed = false;
  Timer? _armTimer;

  @override
  void dispose() {
    _armTimer?.cancel();
    super.dispose();
  }

  Map<String, dynamic>? get _counts =>
      (widget.clip['_count'] as Map?)?.cast<String, dynamic>();
  Map<String, dynamic>? get _author =>
      (widget.clip['author'] as Map?)?.cast<String, dynamic>();

  void _togglePlay() {
    final c = widget.controller;
    if (c == null) {
      widget.onRequestLoad?.call(); // tap-to-load under Data Saver/weak links
      return;
    }
    if (!c.value.isInitialized) return;
    setState(() {
      _paused = !_paused;
      _paused ? c.pause() : c.play();
    });
  }

  Future<void> _act(String action) async {
    final id = widget.clip['id'] as String;
    await AuthState.instance.call('POST', '/v1/intel/$id/$action');
  }

  Future<void> _confirm() async {
    final id = widget.clip['id'] as String;
    await AuthState.instance
        .call('POST', '/v1/verification/reports/$id/confirm');
  }

  /// Misclick guard — first tap arms ("Sure?"), second tap within 3s commits.
  void _confirmTap() {
    if (_confirmArmed) {
      _armTimer?.cancel();
      setState(() => _confirmArmed = false);
      unawaited(_confirm());
      return;
    }
    setState(() => _confirmArmed = true);
    _armTimer?.cancel();
    _armTimer = Timer(const Duration(seconds: 3), () {
      if (mounted) setState(() => _confirmArmed = false);
    });
  }

  void _openComments() {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _CommentsSheet(reportId: widget.clip['id'] as String),
    );
  }

  void _report() {
    showModalBottomSheet<void>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (final (label, reason) in [
              ('Misinformation', 'MISINFORMATION'),
              ('Dangerous content', 'DANGEROUS_CONTENT'),
              ('Copyright violation', 'COPYRIGHT'),
              ('Privacy violation', 'PRIVACY'),
              ('Other', 'OTHER'),
            ])
              ListTile(
                title: Text(label),
                onTap: () async {
                  Navigator.pop(ctx);
                  await AuthState.instance.call(
                      'POST', '/v1/intel/${widget.clip['id']}/report',
                      body: {'reason': reason});
                },
              ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    final ready = c != null && c.value.isInitialized;
    final stream = widget.clip['stream'] as Map<String, dynamic>?;
    final country = widget.clip['country'] as Map<String, dynamic>?;
    final locality = widget.clip['locality'] as Map<String, dynamic>?;
    final category = widget.clip['category'] as Map<String, dynamic>?;
    final linked = widget.clip['linkedReport'] as Map<String, dynamic>?;
    final profile = _author?['profile'] as Map<String, dynamic>?;

    return GestureDetector(
      onTap: _togglePlay,
      onLongPress: widget.onToggleMute,
      child: Stack(
        fit: StackFit.expand,
        children: [
          // Video / poster / processing placeholder
          if (ready)
            Center(
              child: AspectRatio(
                aspectRatio: c.value.aspectRatio,
                child: VideoPlayer(c),
              ),
            )
          else
            Container(
              color: AppColorsDark.bgSecondary,
              child: stream?['poster'] is String
                  ? Image.network(stream!['poster'] as String, fit: BoxFit.cover)
                  : const Center(
                      child: Icon(Icons.movie_outlined,
                          color: Colors.white24, size: 64)),
            ),

          // Pause glyph — or a tap-to-play affordance when the video
          // hasn't loaded yet (Data Saver / weak connection).
          if (_paused || !ready)
            const Center(
              child: Icon(Icons.play_arrow, color: Colors.white70, size: 72),
            ),

          // Bottom gradient + metadata
          Positioned(
            left: 0,
            right: 76,
            bottom: 0,
            child: Container(
              padding: const EdgeInsets.fromLTRB(16, 48, 12, 24),
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.bottomCenter,
                  end: Alignment.topCenter,
                  colors: [Colors.black87, Colors.transparent],
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(children: [
                    CircleAvatar(
                      radius: 14,
                      backgroundColor: AppColorsDark.accentSubtle,
                      backgroundImage: profile?['avatarUrl'] is String
                          ? NetworkImage(profile!['avatarUrl'] as String)
                          : null,
                      child: profile?['avatarUrl'] is String
                          ? null
                          : Text(
                              (_author?['handle'] as String? ?? '?')
                                  .substring(0, 1)
                                  .toUpperCase(),
                              style: const TextStyle(
                                  color: Colors.white, fontSize: 12)),
                    ),
                    const SizedBox(width: 8),
                    Flexible(
                      child: Text(
                        '@${_author?['handle'] ?? 'anonymous'}',
                        style: const TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w700,
                            fontSize: 14),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    const SizedBox(width: 8),
                    VerificationBadge(
                      compact: true,
                      status: (widget.clip['verificationStatus'] as String? ??
                              'UNVERIFIED')
                          .toString()
                          .toLowerCase()
                          .replaceAll('_or_retracted', 'OrRetracted'),
                    ),
                  ]),
                  const SizedBox(height: 10),
                  if (widget.clip['description'] is String)
                    Text(
                      widget.clip['description'] as String,
                      maxLines: 3,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(color: Colors.white, fontSize: 14),
                    ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      if (country != null)
                        _Tag(
                            icon: Icons.place,
                            label: locality != null
                                ? '${locality['name']}, ${country['iso2']}'
                                : '${country['name']}'),
                      if (category != null)
                        _Tag(
                            icon: Icons.label_outline,
                            label: '${category['label']}'),
                      _Tag(
                          icon: Icons.schedule,
                          label: _relTimeClip(
                              widget.clip['publishedAt'] as String?)),
                    ],
                  ),
                  if (linked != null) ...[
                    const SizedBox(height: 8),
                    GestureDetector(
                      onTap: () => context.push(AppRoutes.intel(linked['id'])),
                      child: _Tag(
                        icon: Icons.link,
                        label: 'Linked: ${linked['publicRef']}',
                        accent: true,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),

          // Action rail
          Positioned(
            right: 8,
            bottom: 96,
            child: Column(
              children: [
                _RailButton(
                    icon: _confirmArmed
                        ? Icons.check_circle
                        : Icons.check_circle_outline,
                    label: _confirmArmed
                        ? 'Sure?'
                        : _fmtCount(_counts?['confirmations'] as num?),
                    accent: _confirmArmed,
                    onTap: _confirmTap),
                _RailButton(
                    icon: Icons.comment_outlined,
                    label: _fmtCount(_counts?['comments'] as num?),
                    onTap: _openComments),
                _RailButton(
                    icon: Icons.repeat,
                    label: _fmtCount(_counts?['reposts'] as num?),
                    onTap: () => _act('repost')),
                _RailButton(
                    icon: Icons.bookmark_outline,
                    label: 'Save',
                    onTap: () => _act('bookmark')),
                _RailButton(
                    icon: widget.muted ? Icons.volume_off : Icons.volume_up,
                    label: widget.muted ? 'Muted' : 'Sound',
                    onTap: widget.onToggleMute),
                _RailButton(
                    icon: Icons.flag_outlined, label: 'Report', onTap: _report),
              ],
            ),
          ),

          // Processing banner
          if (stream == null || stream['status'] != 'READY')
            Positioned(
              top: 96,
              left: 0,
              right: 0,
              child: Center(
                child: Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(
                    color: Colors.black54,
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: const Text('Processing video…',
                      style: TextStyle(color: Colors.white70, fontSize: 12)),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _Tag extends StatelessWidget {
  const _Tag({required this.icon, required this.label, this.accent = false});
  final IconData icon;
  final String label;
  final bool accent;

  @override
  Widget build(BuildContext context) {
    final color = accent ? AppColorsDark.accentPrimary : Colors.white70;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: Colors.black45,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
            color: accent ? AppColorsDark.accentPrimary : Colors.white24),
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 12, color: color),
        const SizedBox(width: 4),
        Text(label, style: TextStyle(color: color, fontSize: 11)),
      ]),
    );
  }
}

class _RailButton extends StatelessWidget {
  const _RailButton(
      {required this.icon,
      required this.label,
      required this.onTap,
      this.accent = false});
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool accent;

  @override
  Widget build(BuildContext context) {
    final color = accent ? AppColorsDark.accentPrimary : Colors.white;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: GestureDetector(
        onTap: onTap,
        child: Column(children: [
          Icon(icon, color: color, size: 28),
          const SizedBox(height: 2),
          Text(label, style: TextStyle(color: color, fontSize: 11)),
        ]),
      ),
    );
  }
}

/// Comments bottom sheet — same backend as intel detail.
class _CommentsSheet extends StatefulWidget {
  const _CommentsSheet({required this.reportId});
  final String reportId;

  @override
  State<_CommentsSheet> createState() => _CommentsSheetState();
}

class _CommentsSheetState extends State<_CommentsSheet> {
  final _draft = TextEditingController();
  List<Map<String, dynamic>> _items = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final res = await AuthState.instance
        .call('GET', '/v1/intel/${widget.reportId}/comments');
    if (!mounted) return;
    setState(() {
      _loading = false;
      _items = (res.data?['items'] as List?)
              ?.whereType<Map<String, dynamic>>()
              .toList() ??
          (res.data is List
              ? (res.data as List).whereType<Map<String, dynamic>>().toList()
              : []);
    });
  }

  Future<void> _post() async {
    final body = _draft.text.trim();
    if (body.isEmpty) return;
    _draft.clear();
    await AuthState.instance.call('POST', '/v1/intel/${widget.reportId}/comments',
        body: {'body': body});
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding:
          EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: SizedBox(
        height: MediaQuery.of(context).size.height * 0.6,
        child: Column(children: [
          const SizedBox(height: 8),
          Container(
              width: 36,
              height: 4,
              decoration: BoxDecoration(
                  color: Colors.white24,
                  borderRadius: BorderRadius.circular(2))),
          const Padding(
            padding: EdgeInsets.all(12),
            child: Text('Comments',
                style: TextStyle(
                    color: Colors.white, fontWeight: FontWeight.w700)),
          ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _items.isEmpty
                    ? const Center(
                        child: Text('No comments yet',
                            style: TextStyle(color: Colors.white54)))
                    : ListView.builder(
                        itemCount: _items.length,
                        itemBuilder: (_, i) {
                          final c = _items[i];
                          final author =
                              (c['author'] as Map?)?['handle'] ?? 'anonymous';
                          return ListTile(
                            dense: true,
                            title: Text('@$author',
                                style: const TextStyle(
                                    color: Colors.white70, fontSize: 12)),
                            subtitle: Text('${c['body'] ?? ''}',
                                style: const TextStyle(color: Colors.white)),
                          );
                        },
                      ),
          ),
          Padding(
            padding: const EdgeInsets.all(8),
            child: Row(children: [
              Expanded(
                child: TextField(
                  controller: _draft,
                  style: const TextStyle(color: Colors.white),
                  decoration: const InputDecoration(
                      hintText: 'Add a comment…',
                      hintStyle: TextStyle(color: Colors.white38),
                      isDense: true),
                  onSubmitted: (_) => _post(),
                ),
              ),
              IconButton(
                  icon: const Icon(Icons.send, color: Colors.white),
                  onPressed: _post),
            ]),
          ),
        ]),
      ),
    );
  }
}

class _EmptyClips extends StatelessWidget {
  const _EmptyClips();

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        const Icon(Icons.play_circle_outline, color: Colors.white24, size: 64),
        const SizedBox(height: 12),
        const Text('No clips yet', style: TextStyle(color: Colors.white70)),
        const SizedBox(height: 4),
        const Text('Field videos from correspondents will appear here.',
            style: TextStyle(color: Colors.white38, fontSize: 12)),
      ]),
    );
  }
}

class _ErrorState extends StatelessWidget {
  const _ErrorState({required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        const Icon(Icons.error_outline, color: Colors.white24, size: 56),
        const SizedBox(height: 12),
        Text(message, style: const TextStyle(color: Colors.white70)),
        const SizedBox(height: 12),
        FilledButton.tonal(onPressed: onRetry, child: const Text('Retry')),
      ]),
    );
  }
}
