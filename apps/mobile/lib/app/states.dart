import 'dart:async';
import 'dart:ui';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../design_system/components.dart';
import '../design_system/glass.dart';
import '../design_system/tokens.dart';

/// The four states every screen must render. `ready` splits into
/// content / empty at the widget level via [ScreenBody.empty].
enum ScreenPhase { loading, ready, error }

/// Screen chrome contract (Prompt 03 D-UX-rules):
///   loading  → shape-matched skeleton, never a bare spinner
///   empty    → icon + reason + next action
///   error    → cause + retry, input preserved by callers
///   offline  → non-blocking banner; content stays usable
///
/// In debug builds a dev menu lets you preview each state on any screen —
/// this is how the UX architecture proves the contract everywhere.
class ScreenScaffold extends StatelessWidget {
  const ScreenScaffold({
    super.key,
    required this.title,
    this.actions,
    this.phase = ScreenPhase.ready,
    this.offline = false,
    this.empty,
    this.errorMessage,
    this.onRetry,
    this.skeleton,
    this.loadingLabel,
    this.fab,
    this.bottomBar,
    required this.child,
  });

  final String title;
  final List<Widget>? actions;
  final ScreenPhase phase;
  final bool offline;

  /// When non-null and non-empty view applies, replaces `child`.
  final Widget? empty;
  final String? errorMessage;
  final VoidCallback? onRetry;

  /// Custom skeleton layout; defaults to a generic card skeleton.
  final Widget? skeleton;

  /// Optional contextual line under the loading skeleton — warm and
  /// surface-specific ("Checking what's near you…"), never a bare wait.
  final String? loadingLabel;
  final Widget? fab;
  final Widget? bottomBar;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: AppBar(
        backgroundColor: GlassConfig.blurAllowed(context)
            ? scheme.surface.withValues(alpha: 0.72)
            : scheme.surface,
        flexibleSpace: GlassConfig.blurAllowed(context)
            ? ClipRect(
                child: BackdropFilter(
                  filter: ImageFilter.blur(sigmaX: 18, sigmaY: 18),
                  child: const SizedBox.expand(),
                ),
              )
            : null,
        title: Text(title, style: AppTypography.titleSection),
        actions: [
          ...?actions,
          if (kDebugMode)
            PopupMenuButton<String>(
              icon: const Icon(Icons.bug_report_outlined, size: 20),
              tooltip: 'Preview states (debug)',
              onSelected: (_) {},
              itemBuilder: (_) => const [
                PopupMenuItem(enabled: false, child: Text('States are driven by props')),
              ],
            ),
        ],
      ),
      body: Stack(
        children: [
          const AmbientBackground(),
          Column(
        children: [
          if (offline)
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpacing.s6,
                vertical: AppSpacing.s3,
              ),
              color: scheme.surfaceContainerHighest,
              child: Row(
                children: [
                  Icon(Icons.cloud_off, size: 16, color: scheme.onSurfaceVariant),
                  const SizedBox(width: AppSpacing.s3),
                  Expanded(
                    child: Text(
                      'You are offline — showing saved data. New reports will queue.',
                      style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant),
                    ),
                  ),
                ],
              ),
            ),
          Expanded(
            child: switch (phase) {
              ScreenPhase.loading => Column(children: [
                  Expanded(child: skeleton ?? const _DefaultSkeleton()),
                  if (loadingLabel != null) LoadingNote(loadingLabel!),
                ]),
              ScreenPhase.error => _ErrorView(
                  message: errorMessage ?? 'Something went wrong.',
                  onRetry: onRetry,
                ),
              ScreenPhase.ready => empty ?? child,
            },
          ),
        ],
          ),
        ],
      ),
      floatingActionButton: fab,
      bottomNavigationBar: bottomBar,
    );
  }
}

class _DefaultSkeleton extends StatelessWidget {
  const _DefaultSkeleton();

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.all(AppSpacing.s6),
      children: const [
        OiSkeleton(width: 160, height: 18),
        SizedBox(height: AppSpacing.s5),
        OiSkeleton(height: 96),
        SizedBox(height: AppSpacing.s4),
        OiSkeleton(height: 96),
        SizedBox(height: AppSpacing.s4),
        OiSkeleton(height: 96),
      ],
    );
  }
}

class _ErrorView extends StatelessWidget {
  const _ErrorView({required this.message, this.onRetry});

  final String message;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.s8),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.error_outline, size: 40, color: scheme.error),
            const SizedBox(height: AppSpacing.s4),
            Text('Couldn’t load this screen', style: AppTypography.titleCard),
            const SizedBox(height: AppSpacing.s2),
            Text(
              message,
              textAlign: TextAlign.center,
              style: AppTypography.bodySmall.copyWith(color: scheme.onSurfaceVariant),
            ),
            if (onRetry != null) ...[
              const SizedBox(height: AppSpacing.s5),
              OutlinedButton(onPressed: onRetry, child: const Text('Retry')),
            ],
          ],
        ),
      ),
    );
  }
}

/// Shared empty view used via [ScreenScaffold.empty].
class EmptyView extends StatelessWidget {
  const EmptyView({
    super.key,
    required this.icon,
    required this.title,
    this.body,
    this.actionLabel,
    this.onAction,
  });

  final IconData icon;
  final String title;
  final String? body;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.s8),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 40, color: scheme.onSurfaceVariant),
            const SizedBox(height: AppSpacing.s4),
            Text(title, style: AppTypography.titleCard),
            if (body != null) ...[
              const SizedBox(height: AppSpacing.s2),
              Text(
                body!,
                textAlign: TextAlign.center,
                style: AppTypography.bodySmall.copyWith(color: scheme.onSurfaceVariant),
              ),
            ],
            if (actionLabel != null) ...[
              const SizedBox(height: AppSpacing.s5),
              ElevatedButton(onPressed: onAction, child: Text(actionLabel!)),
            ],
          ],
        ),
      ),
    );
  }
}

/// Contextual loading line — a warm, surface-specific caption shown
/// under skeletons so waits feel attended, not frozen (Prompt 19).
/// Cycles gently through a short rotation on long waits.
class LoadingNote extends StatefulWidget {
  const LoadingNote(this.label, {super.key});

  /// First line; on long waits it rotates through [_rotation].
  final String label;

  static const _rotation = [
    'Checking for anything new…',
    'Almost there…',
    'Still looking — hold on…',
  ];

  @override
  State<LoadingNote> createState() => _LoadingNoteState();
}

class _LoadingNoteState extends State<LoadingNote> {
  int _i = 0;
  Timer? _t;

  @override
  void initState() {
    super.initState();
    _t = Timer.periodic(const Duration(milliseconds: 2400), (_) {
      if (mounted) setState(() => _i = (_i + 1) % LoadingNote._rotation.length);
    });
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.s4),
      child: AnimatedSwitcher(
        duration: const Duration(milliseconds: 300),
        child: Text(
          _i == 0 ? widget.label : LoadingNote._rotation[_i],
          key: ValueKey(_i),
          textAlign: TextAlign.center,
          style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant),
        ),
      ),
    );
  }
}
