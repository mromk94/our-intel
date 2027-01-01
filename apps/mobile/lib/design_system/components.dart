import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../app/api.dart';
import '../app/prefs.dart';
import 'motion.dart';
import 'theme.dart';
import 'tokens.dart';

/// ISO 3166-1 alpha-2 → regional-indicator flag emoji (zero-asset flags).
String flagEmoji(String iso2) {
  final code = iso2.trim().toUpperCase();
  if (code.length != 2 || !RegExp(r'^[A-Z]{2}$').hasMatch(code)) return '🏳️';
  return String.fromCharCodes(
    code.codeUnits.map((c) => 0x1F1E6 + c - 0x41),
  );
}

/// Signature location header — the visual identity of an Intel report.
/// Compact single line: 🇳🇬 NIGERIA | LAGOS | ETI-OSA · landmark · category.
class LocationHeader extends StatelessWidget {
  const LocationHeader({
    super.key,
    required this.countryCode,
    required this.country,
    this.region,
    this.locality,
    this.landmark,
    this.categoryLabel,
    this.categoryKey,
  });

  final String countryCode;
  final String country;
  final String? region;
  final String? locality;
  final String? landmark;
  final String? categoryLabel;
  final String? categoryKey;

  @override
  Widget build(BuildContext context) {
    final parts = [country, region, locality].whereType<String>();
    final sep = TextSpan(
      text: '  |  ',
      style: AppTypography.caption.copyWith(
        color: Theme.of(context).colorScheme.outline,
      ),
    );

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(flagEmoji(countryCode), style: const TextStyle(fontSize: 14)),
        const SizedBox(width: AppSpacing.s3),
        Flexible(
          child: Text.rich(
            TextSpan(
              children: [
                for (var i = 0; i < parts.length; i++) ...[
                  if (i > 0) sep,
                  TextSpan(
                    text: parts.elementAt(i).toUpperCase(),
                    style: AppTypography.caption.copyWith(
                      color: Theme.of(context).colorScheme.onSurface,
                      fontWeight: FontWeight.w600,
                      letterSpacing: 0.6,
                    ),
                  ),
                ],
                if (landmark != null)
                  TextSpan(
                    text: '  ·  $landmark',
                    style: AppTypography.caption.copyWith(
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                    ),
                  ),
              ],
            ),
            overflow: TextOverflow.ellipsis,
          ),
        ),
        if (categoryLabel != null) ...[
          const SizedBox(width: AppSpacing.s3),
          _CategoryBadge(label: categoryLabel!, colorKey: categoryKey ?? 'general'),
        ],
      ],
    );
  }
}

class _CategoryBadge extends StatelessWidget {
  const _CategoryBadge({required this.label, required this.colorKey});

  final String label;
  final String colorKey;

  @override
  Widget build(BuildContext context) {
    final color = context.categoryColors[colorKey] ?? context.categoryColors['general']!;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(AppRadius.pill.toDouble()),
        border: Border.all(color: color.withValues(alpha: 0.5)),
      ),
      child: Text(
        label.toUpperCase(),
        style: AppTypography.overline.copyWith(color: color, fontSize: 10),
      ),
    );
  }
}

/// Verification badge — status carried by icon + label + color (never color alone).
class VerificationBadge extends StatelessWidget {
  const VerificationBadge({super.key, required this.status, this.compact = false});

  /// 'unverified' | 'corroborated' | 'verified' | 'disputed' | 'falseOrRetracted'
  final String status;
  final bool compact;

  static const _meta = <String, (String label, String icon)>{
    'unverified': ('Unverified', '◌'),
    'corroborated': ('Corroborated', '◍'),
    'verified': ('Verified', '✓'),
    'disputed': ('Disputed', '⚠'),
    'falseOrRetracted': ('False', '✕'),
  };

  @override
  Widget build(BuildContext context) {
    final meta = _meta[status] ?? _meta['unverified']!;
    final color = context.verificationColors[status] ??
        context.verificationColors['unverified']!;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(AppRadius.pill.toDouble()),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(meta.$2, style: TextStyle(color: color, fontSize: 11)),
          if (!compact) ...[
            const SizedBox(width: 4),
            Text(meta.$1, style: AppTypography.caption.copyWith(color: color)),
          ],
        ],
      ),
    );
  }
}

/// Incident status dot + label — lifecycle dimension, independent of
/// verification. `active` carries the live pulse animation.
class StatusIndicator extends StatelessWidget {
  const StatusIndicator({super.key, required this.status});

  /// 'unknown' | 'developing' | 'active' | 'resolved' | 'closed'
  final String status;

  static const _labels = <String, String>{
    'unknown': 'Status unknown',
    'developing': 'Developing',
    'active': 'Active',
    'resolved': 'Resolved',
    'closed': 'Closed',
  };

  @override
  Widget build(BuildContext context) {
    final color = context.incidentColors[status] ?? context.incidentColors['unknown']!;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        status == 'active' ? _PulsingDot(color: color) : _Dot(color: color),
        const SizedBox(width: AppSpacing.s2),
        Text(
          _labels[status] ?? status,
          style: AppTypography.caption.copyWith(color: color),
        ),
      ],
    );
  }
}

class _Dot extends StatelessWidget {
  const _Dot({required this.color});
  final Color color;
  @override
  Widget build(BuildContext context) => Container(
        width: 8,
        height: 8,
        decoration: BoxDecoration(color: color, shape: BoxShape.circle),
      );
}

class _PulsingDot extends StatefulWidget {
  const _PulsingDot({required this.color});
  final Color color;

  @override
  State<_PulsingDot> createState() => _PulsingDotState();
}

class _PulsingDotState extends State<_PulsingDot> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1400),
  )..repeat(reverse: true);

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return FadeTransition(
      opacity: Tween(begin: 0.4, end: 1.0).animate(
        CurvedAnimation(parent: _c, curve: Curves.easeInOut),
      ),
      child: _Dot(color: widget.color),
    );
  }
}

/// Compact location pill — followed areas and filter summaries.
class LocationPill extends StatelessWidget {
  const LocationPill({super.key, this.countryCode, required this.label, this.accent = false});

  final String? countryCode;
  final String label;
  final bool accent;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: accent ? scheme.primary.withValues(alpha: 0.12) : scheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(AppRadius.pill.toDouble()),
        border: accent ? null : Border.all(color: scheme.outline),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (countryCode != null) ...[
            Text(flagEmoji(countryCode!), style: const TextStyle(fontSize: 12)),
            const SizedBox(width: 5),
          ],
          Text(
            label,
            style: AppTypography.caption.copyWith(
              color: accent ? scheme.primary : scheme.onSurface,
            ),
          ),
        ],
      ),
    );
  }
}

/// Toggleable filter chip (feed/map/search filters).
class FilterChipOi extends StatelessWidget {
  const FilterChipOi({
    super.key,
    required this.label,
    this.active = false,
    this.count,
    this.onTap,
  });

  final String label;
  final bool active;
  final int? count;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return AnimatedContainer(
      duration: OiMotion.of(context, AppMotion.fast),
      curve: AppCurves.standard,
      decoration: BoxDecoration(
        color: active ? scheme.primary.withValues(alpha: 0.12) : scheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(AppRadius.pill.toDouble()),
      ),
      child: InkWell(
        onTap: onTap == null
            ? null
            : () {
                OiHaptics.select();
                onTap!();
              },
        borderRadius: BorderRadius.circular(AppRadius.pill.toDouble()),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(AppRadius.pill.toDouble()),
            border: Border.all(color: active ? scheme.primary : scheme.outline),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                label,
                style: AppTypography.meta.copyWith(
                  color: active ? scheme.primary : scheme.onSurface,
                ),
              ),
              if (count != null) ...[
                const SizedBox(width: 5),
                Text(
                  '$count',
                  style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Feed card — location header, author, description, badges, stats strip.
class IntelCard extends StatelessWidget {
  const IntelCard({
    super.key,
    required this.locationHeader,
    required this.description,
    this.title,
    this.author,
    this.relativeTime,
    this.verificationStatus,
    this.incidentStatus,
    this.stats,
    this.onTap,
  });

  final LocationHeader locationHeader;
  final String? title;
  final String description;
  final String? author;
  final String? relativeTime;
  final String? verificationStatus;
  final String? incidentStatus;
  final String? stats;
  final VoidCallback? onTap;

  static const _statusHint = {
    'unverified': 'Nobody has independently confirmed this yet.',
    'corroborated': 'Other people have reported similar observations.',
    'verified': 'Evidence has been reviewed and the report meets our verification standard.',
    'disputed': 'People have submitted conflicting information.',
    'false_or_retracted': 'This report was retracted or found false.',
  };

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final dark = Theme.of(context).brightness == Brightness.dark;
    final developing = incidentStatus == 'active' || incidentStatus == 'developing';
    final hint = _statusHint[verificationStatus];
    return OiPressable(
      child: Card(
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
        side: BorderSide(
          color: developing
              ? const Color(0xFFF4B84A).withValues(alpha: 0.4)
              : (dark ? const Color(0xFF94BEE9) : const Color(0xFF0B1220))
                  .withValues(alpha: dark ? 0.14 : 0.08),
        ),
      ),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.s6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (developing)
                Padding(
                  padding: const EdgeInsets.only(bottom: AppSpacing.s3),
                  child: Row(
                    children: [
                      Container(
                        width: 7, height: 7,
                        decoration: const BoxDecoration(
                          color: Color(0xFFF4B84A), shape: BoxShape.circle),
                      ),
                      const SizedBox(width: 6),
                      Text(
                        incidentStatus == 'active'
                            ? 'SITUATION ONGOING'
                            : 'SITUATION DEVELOPING',
                        style: AppTypography.overline.copyWith(
                          color: const Color(0xFFF4B84A), letterSpacing: 0.6),
                      ),
                    ],
                  ),
                ),
              Row(
                children: [
                  Expanded(child: locationHeader),
                  if (relativeTime != null)
                    Text(
                      relativeTime!,
                      style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant),
                    ),
                ],
              ),
              if (author != null) ...[
                const SizedBox(height: AppSpacing.s2),
                Text(author!, style: AppTypography.meta),
              ],
              if (title != null) ...[
                const SizedBox(height: AppSpacing.s3),
                Text(title!, style: AppTypography.titleCard),
              ],
              const SizedBox(height: AppSpacing.s3),
              Text(description, style: AppTypography.bodySmall),
              if (verificationStatus != null || incidentStatus != null) ...[
                const SizedBox(height: AppSpacing.s4),
                Wrap(
                  spacing: AppSpacing.s2,
                  children: [
                    if (verificationStatus != null)
                      VerificationBadge(status: verificationStatus!),
                    if (incidentStatus != null) StatusIndicator(status: incidentStatus!),
                  ],
                ),
              ],
              if (hint != null)
                Padding(
                  padding: const EdgeInsets.only(top: AppSpacing.s1),
                  child: Text(
                    hint,
                    style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant),
                  ),
                ),
              if (stats != null) ...[
                const SizedBox(height: AppSpacing.s4),
                Text(
                  stats!,
                  style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant),
                ),
              ],
            ],
          ),
        ),
      ),
      ),
    );
  }
}

/// Compact user identity row.
class ProfileCard extends StatelessWidget {
  const ProfileCard({
    super.key,
    required this.name,
    required this.handle,
    this.meta,
    this.verified = false,
    this.trailing,
    this.onTap,
  });

  final String name;
  final String handle;
  final String? meta;
  final bool verified;
  final Widget? trailing;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final initials = name
        .split(RegExp(r'\s+'))
        .where((p) => p.isNotEmpty)
        .take(2)
        .map((p) => p[0])
        .join()
        .toUpperCase();
    return Card(
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.s5),
          child: Row(
            children: [
              CircleAvatar(
                radius: 22,
                backgroundColor: scheme.primary.withValues(alpha: 0.15),
                child: Text(initials, style: AppTypography.titleCard.copyWith(color: scheme.primary)),
              ),
              const SizedBox(width: AppSpacing.s5),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Flexible(
                          child: Text(name, style: AppTypography.titleCard, overflow: TextOverflow.ellipsis),
                        ),
                        if (verified) ...[
                          const SizedBox(width: 4),
                          Icon(Icons.check_circle, size: 15, color: scheme.primary),
                        ],
                      ],
                    ),
                    Text(
                      '@$handle${meta != null ? ' · $meta' : ''}',
                      style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant),
                    ),
                  ],
                ),
              ),
              if (trailing != null) trailing!,
            ],
          ),
        ),
      ),
    );
  }
}

/// Shimmer placeholder — shape-matched, never a spinner for content areas.
class OiSkeleton extends StatelessWidget {
  const OiSkeleton({super.key, this.width, this.height = 16, this.circle = false});

  final double? width;
  final double height;
  final bool circle;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHighest,
        borderRadius: circle ? null : BorderRadius.circular(AppRadius.sm.toDouble()),
        shape: circle ? BoxShape.circle : BoxShape.rectangle,
      ),
    );
  }
}

/// Contextual hint — a small dismissible tip that appears once per
/// install. Dismissal persists in SharedPreferences (`oi_hint_<id>`),
/// so tips never nag. `feature` links it to the learning layer: once a
/// feature has been explored, its hints stop showing (Prompt 18).
class OiHint extends StatefulWidget {
  const OiHint({super.key, required this.id, required this.text, this.feature});

  final String id;
  final String text;
  final String? feature;

  @override
  State<OiHint> createState() => _OiHintState();
}

class _OiHintState extends State<OiHint> {
  bool _hidden = true; // don't flash before prefs resolve
  SharedPreferences? _prefs;

  @override
  void initState() {
    super.initState();
    SharedPreferences.getInstance().then((p) {
      _prefs = p;
      if (mounted) {
        setState(() => _hidden =
            p.getBool('oi_hint_${widget.id}') == true ||
            (widget.feature != null &&
                UserPrefs.instance.isExplored(widget.feature!)));
      }
    }).catchError((_) {
      if (mounted) setState(() => _hidden = false);
    });
  }

  @override
  Widget build(BuildContext context) {
    if (_hidden) return const SizedBox.shrink();
    final scheme = Theme.of(context).colorScheme;
    return Semantics(
      label: 'Tip: ${widget.text}',
      child: Container(
        margin: const EdgeInsets.only(bottom: AppSpacing.s3),
        padding: const EdgeInsets.symmetric(horizontal: AppSpacing.s4, vertical: AppSpacing.s3),
        decoration: BoxDecoration(
          color: scheme.primary.withValues(alpha: 0.07),
          borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
          border: Border.all(color: scheme.primary.withValues(alpha: 0.25)),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(Icons.lightbulb_outline, size: 16, color: scheme.primary),
            const SizedBox(width: AppSpacing.s3),
            Expanded(
              child: Text(
                widget.text,
                style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant, height: 1.4),
              ),
            ),
            InkWell(
              onTap: () {
                setState(() => _hidden = true);
                _prefs?.setBool('oi_hint_${widget.id}', true);
              },
              child: Padding(
                padding: const EdgeInsets.all(2),
                child: Icon(Icons.close, size: 14, color: scheme.onSurfaceVariant),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Shared "report this content" sheet — one moderation flow for reports and
/// comments. Posts a real flag to `path`; only confirms on a real 2xx.
Future<void> showReportSheet(
  BuildContext context, {
  required String path,
  String? subject,
}) {
  return showModalBottomSheet(
    context: context,
    isScrollControlled: true,
    builder: (ctx) => _ReportSheet(path: path, subject: subject),
  );
}

class _ReportSheet extends StatefulWidget {
  const _ReportSheet({required this.path, this.subject});

  final String path;
  final String? subject;

  @override
  State<_ReportSheet> createState() => _ReportSheetState();
}

class _ReportSheetState extends State<_ReportSheet> {
  static const _reasons = [
    ('FALSE_INFORMATION', 'False or misleading information'),
    ('SPAM', 'Spam or advertising'),
    ('HARASSMENT', 'Harassment or hate'),
    ('VIOLENCE', 'Threats or violence'),
    ('PRIVACY', "Exposes someone's private information"),
    ('OTHER', 'Something else'),
  ];

  String _reason = 'OTHER';
  bool _busy = false;
  final _detail = TextEditingController();

  @override
  void dispose() {
    _detail.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    setState(() => _busy = true);
    final r = await AuthState.instance.call('POST', widget.path, body: {
      'reason': _reason,
      if (_detail.text.trim().isNotEmpty) 'detail': _detail.text.trim(),
    });
    if (!mounted) return;
    Navigator.of(context).pop();
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(r.ok
          ? 'Flagged — moderators will take a look.'
          : (r.error ?? "Couldn't send the report — try again.")),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.only(
          left: AppSpacing.s6,
          right: AppSpacing.s6,
          top: AppSpacing.s6,
          bottom: AppSpacing.s6 + MediaQuery.of(context).viewInsets.bottom,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Report this content', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s2),
            Text(
              widget.subject ??
                  "Tell moderators what's wrong. Flags are reviewed — reporting doesn't remove content instantly.",
              style: AppTypography.bodySmall.copyWith(color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: AppSpacing.s3),
            for (final (value, label) in _reasons)
              RadioListTile<String>(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(label, style: AppTypography.bodySmall),
                value: value,
                groupValue: _reason,
                onChanged: _busy ? null : (v) => setState(() => _reason = v ?? 'OTHER'),
              ),
            TextField(
              controller: _detail,
              maxLength: 500,
              minLines: 1,
              maxLines: 3,
              decoration: const InputDecoration(
                hintText: 'Anything else we should know? (optional)',
                isDense: true,
                counterText: '',
              ),
            ),
            const SizedBox(height: AppSpacing.s3),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(
                  onPressed: _busy ? null : () => Navigator.of(context).pop(),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: AppSpacing.s2),
                FilledButton(
                  onPressed: _busy ? null : _send,
                  child: Text(_busy ? 'Sending…' : 'Send report'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
