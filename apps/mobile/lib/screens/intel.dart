import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/theme.dart';
import '../design_system/tokens.dart';

/// Intel detail — the full report view. Actions per journeys: confirm
/// observation, add supporting evidence, comment, save, watch updates.
class IntelDetailScreen extends StatefulWidget {
  const IntelDetailScreen({super.key, required this.intelId});

  final String intelId;

  @override
  State<IntelDetailScreen> createState() => _IntelDetailScreenState();
}

class _IntelDetailScreenState extends State<IntelDetailScreen> {
  bool _saved = false;
  bool _confirmed = false;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ScreenScaffold(
      title: 'Report',
      actions: [
        IconButton(
          icon: Icon(_saved ? Icons.bookmark : Icons.bookmark_outline),
          tooltip: _saved ? 'Saved to collection' : 'Save report',
          onPressed: () => setState(() => _saved = !_saved),
        ),
        IconButton(
          icon: const Icon(Icons.share_outlined),
          tooltip: 'Share',
          onPressed: () {},
        ),
        IconButton(
          icon: const Icon(Icons.history),
          tooltip: 'Timeline',
          onPressed: () => context.push(AppRoutes.intelTimeline(widget.intelId)),
        ),
      ],
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          const LocationHeader(
            countryCode: 'NG',
            country: 'Nigeria',
            region: 'Lagos',
            locality: 'Alimosho',
            categoryLabel: 'Election',
            categoryKey: 'elections',
          ),
          const SizedBox(height: AppSpacing.s4),
          Text(
            'INEC suspends collation in Lagos after ballot-snatching report',
            style: AppTypography.titleScreen,
          ),
          const SizedBox(height: AppSpacing.s3),
          Text('Adaeze O. · 12m ago',
              style: AppTypography.meta.copyWith(color: scheme.onSurfaceVariant)),
          const SizedBox(height: AppSpacing.s4),
          const Wrap(
            spacing: AppSpacing.s3,
            children: [
              VerificationBadge(status: 'verified'),
              StatusIndicator(status: 'developing'),
            ],
          ),
          const SizedBox(height: AppSpacing.s5),
          const Text(
            'Multiple eyewitness reports describe armed men seizing ballot '
            'boxes in Alimosho. Officials paused counting pending review. '
            'INEC has confirmed an incident report was filed at 14:20 WAT.',
            style: AppTypography.body,
          ),
          const SizedBox(height: AppSpacing.s6),
          _actionRow(context),
          const Divider(height: AppSpacing.s8),
          Text('48 confirmations · 214 comments · 3 updates',
              style: AppTypography.meta.copyWith(color: scheme.onSurfaceVariant)),
          const SizedBox(height: AppSpacing.s4),
          const _CommentComposer(),
        ],
      ),
    );
  }

  Widget _actionRow(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Row(
      children: [
        Expanded(
          child: ElevatedButton.icon(
            onPressed: () => setState(() => _confirmed = !_confirmed),
            icon: Icon(_confirmed ? Icons.check_circle : Icons.check_circle_outline, size: 18),
            label: Text(_confirmed ? 'Confirmed' : 'Confirm'),
            style: ElevatedButton.styleFrom(
              backgroundColor: _confirmed ? scheme.secondary : null,
            ),
          ),
        ),
        const SizedBox(width: AppSpacing.s3),
        OutlinedButton.icon(
          onPressed: () => _showEvidenceSheet(context),
          icon: const Icon(Icons.add_photo_alternate_outlined, size: 18),
          label: const Text('Evidence'),
        ),
      ],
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
                'Attach a photo, video, or audio corroborating this report. '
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

class _CommentComposer extends StatefulWidget {
  const _CommentComposer();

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
            if (_controller.text.trim().isEmpty) return;
            _controller.clear();
            ScaffoldMessenger.of(context)
                .showSnackBar(const SnackBar(content: Text('Comment posted')));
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
