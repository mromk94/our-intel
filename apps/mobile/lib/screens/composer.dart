import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/theme.dart';
import '../design_system/tokens.dart';

/// Intel composer — 8-step report wizard (Prompt 03B Reporting).
///
/// Steps: description → country → admin area → category → evidence →
/// location confirm → review → success. State lives in [_Draft] and survives
/// step navigation and failed submits — input is never lost.
class ReportComposerScreen extends StatefulWidget {
  const ReportComposerScreen({super.key});

  @override
  State<ReportComposerScreen> createState() => _ReportComposerScreenState();
}

class _Draft {
  String description = '';
  String? country;
  String? adminArea;
  String? category;
  String? subcategory;
  final List<String> evidence = <String>[]; // local file refs
  bool locationConfirmed = false;
  bool anonymous = false;
}

class _ReportComposerScreenState extends State<ReportComposerScreen> {
  static const _steps = [
    'Describe',
    'Country',
    'Area',
    'Category',
    'Evidence',
    'Location',
    'Review',
    'Done',
  ];

  final _draft = _Draft();
  final _descController = TextEditingController();
  int _step = 0;
  bool _submitting = false;

  @override
  void dispose() {
    _descController.dispose();
    super.dispose();
  }

  bool get _canNext => switch (_step) {
        0 => _descController.text.trim().length >= 20,
        1 => _draft.country != null,
        2 => _draft.adminArea != null,
        3 => _draft.category != null,
        5 => _draft.locationConfirmed,
        _ => true,
      };

  void _next() {
    _draft.description = _descController.text;
    if (_step == _steps.length - 2) {
      _submit();
    } else {
      setState(() => _step++);
    }
  }

  void _back() => setState(() => _step = _step == 0 ? 0 : _step - 1);

  Future<void> _submit() async {
    setState(() => _submitting = true);
    // Prompt 07 wires the real submission pipeline (draft → queue → publish).
    await Future<void>.delayed(const Duration(milliseconds: 600));
    if (!mounted) return;
    setState(() {
      _submitting = false;
      _step = _steps.length - 1;
    });
  }

  Future<bool> _confirmExit() async {
    if (_descController.text.isEmpty && _draft.country == null) return true;
    final discard = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Discard report draft?'),
        content: const Text('Your description and evidence will be lost.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep editing')),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text('Discard', style: TextStyle(color: Theme.of(ctx).colorScheme.error)),
          ),
        ],
      ),
    );
    return discard ?? false;
  }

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
            // Progress — step i of 8, hairline segments.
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
      case 0: // Report description
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            Text('What is happening?', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s3),
            Text(
              'Facts only — what you saw, heard, or can verify. Minimum 20 characters.',
              style: AppTypography.bodySmall.copyWith(color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: AppSpacing.s5),
            TextField(
              controller: _descController,
              maxLines: 6,
              maxLength: 2000,
              onChanged: (_) => setState(() {}),
              decoration: const InputDecoration(
                hintText: 'e.g. Ballot materials arrived 90 minutes late at PU 12-04, Alimosho…',
              ),
            ),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Report anonymously'),
              subtitle: const Text('Your identity stays hidden from the public.'),
              value: _draft.anonymous,
              onChanged: (v) => setState(() => _draft.anonymous = v),
            ),
          ],
        );
      case 1: // Country selection
        return _OptionsStep(
          title: 'Which country is this about?',
          options: const {
            'NG': '🇳🇬 Nigeria',
            'BR': '🇧🇷 Brazil',
            'IN': '🇮🇳 India',
            'GB': '🇬🇧 United Kingdom',
            'US': '🇺🇸 United States',
          },
          selected: _draft.country,
          onSelect: (v) => setState(() => _draft.country = v),
          footnote: 'Full geography data arrives with the geography engine (Prompt 05).',
        );
      case 2: // Administrative area
        return _OptionsStep(
          title: 'Which state or region?',
          options: const {
            'lagos': 'Lagos',
            'abuja': 'FCT Abuja',
            'kano': 'Kano',
            'rivers': 'Rivers',
          },
          selected: _draft.adminArea,
          onSelect: (v) => setState(() => _draft.adminArea = v),
          footnote: 'Admin areas follow the selected country’s own hierarchy.',
        );
      case 3: // Category
        return _OptionsStep(
          title: 'What kind of report?',
          options: const {
            'elections': '🗳 Elections & Politics',
            'security': '🛡 Crime & Safety',
            'emergency': '🚨 Emergency',
            'weather': '🌦 Weather & Disaster',
            'infrastructure': '🏗 Infrastructure',
            'traffic': '🚦 Traffic & Transit',
            'community': '🤝 Community',
          },
          selected: _draft.category,
          onSelect: (v) => setState(() => _draft.category = v),
        );
      case 4: // Evidence attachment
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            Text('Attach evidence', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s3),
            Text(
              'Photos, video or audio. Original, unedited media is weighted higher.',
              style: AppTypography.bodySmall.copyWith(color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: AppSpacing.s5),
            Wrap(
              spacing: AppSpacing.s3,
              runSpacing: AppSpacing.s3,
              children: [
                for (final e in _draft.evidence)
                  Stack(
                    children: [
                      Container(
                        width: 84,
                        height: 84,
                        decoration: BoxDecoration(
                          color: scheme.surfaceContainerHighest,
                          borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
                        ),
                        child: const Icon(Icons.image_outlined),
                      ),
                      Positioned(
                        top: 2,
                        right: 2,
                        child: InkWell(
                          onTap: () => setState(() => _draft.evidence.remove(e)),
                          child: Icon(Icons.cancel, size: 20, color: scheme.onSurfaceVariant),
                        ),
                      ),
                    ],
                  ),
                InkWell(
                  onTap: () => setState(
                      () => _draft.evidence.add('evidence-${_draft.evidence.length + 1}')),
                  borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
                  child: Container(
                    width: 84,
                    height: 84,
                    decoration: BoxDecoration(
                      border: Border.all(color: scheme.outline),
                      borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
                    ),
                    child: const Icon(Icons.add_a_photo_outlined),
                  ),
                ),
              ],
            ),
          ],
        );
      case 5: // Location confirmation
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.s5),
          children: [
            Text('Confirm the location', style: AppTypography.titleSection),
            const SizedBox(height: AppSpacing.s3),
            Text(
              'Precision matters — reports pin to the exact spot. Your private '
              'location is never stored publicly.',
              style: AppTypography.bodySmall.copyWith(color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: AppSpacing.s5),
            Container(
              height: 160,
              decoration: BoxDecoration(
                color: scheme.surfaceContainerHighest,
                borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
              ),
              child: const Center(child: Icon(Icons.location_on_outlined, size: 40)),
            ),
            const SizedBox(height: AppSpacing.s4),
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(
                'This report happened at ${_draft.adminArea ?? 'the selected area'}, '
                '${_draft.country?.toUpperCase() ?? 'the selected country'}',
                style: AppTypography.bodySmall,
              ),
              value: _draft.locationConfirmed,
              onChanged: (v) => setState(() => _draft.locationConfirmed = v ?? false),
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
                countryCode: _draft.country ?? 'UN',
                country: _draft.country?.toUpperCase() ?? 'UNKNOWN',
                region: _draft.adminArea,
                categoryLabel: _draft.category,
                categoryKey: _draft.category,
              ),
              author: _draft.anonymous ? 'Anonymous' : '@you',
              relativeTime: 'now',
              description:
                  _descController.text.isEmpty ? '(no description)' : _descController.text,
              stats: '${_draft.evidence.length} evidence item(s)',
            ),
            const SizedBox(height: AppSpacing.s4),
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
                Icon(Icons.check_circle_outline, size: 56, color: context.verificationColors['verified']),
                const SizedBox(height: AppSpacing.s5),
                Text('Report submitted', style: AppTypography.titleScreen),
                const SizedBox(height: AppSpacing.s3),
                Text(
                  'It is now unverified — corroboration from the community '
                  'and automated checks will update its status.',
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
    this.footnote,
  });

  final String title;
  final Map<String, String> options;
  final String? selected;
  final ValueChanged<String> onSelect;
  final String? footnote;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ListView(
      padding: const EdgeInsets.all(AppSpacing.s5),
      children: [
        Text(title, style: AppTypography.titleSection),
        const SizedBox(height: AppSpacing.s5),
        for (final e in options.entries)
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.s3),
            child: Material(
              color: selected == e.key
                  ? scheme.primary.withValues(alpha: 0.10)
                  : scheme.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
              child: InkWell(
                onTap: () => onSelect(e.key),
                borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: AppSpacing.s5,
                    vertical: AppSpacing.s5,
                  ),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(AppRadius.md.toDouble()),
                    border: Border.all(
                      color: selected == e.key ? scheme.primary : scheme.outline.withValues(alpha: 0.5),
                    ),
                  ),
                  child: Row(
                    children: [
                      Expanded(child: Text(e.value, style: AppTypography.body)),
                      if (selected == e.key) Icon(Icons.check, color: scheme.primary, size: 18),
                    ],
                  ),
                ),
              ),
            ),
          ),
        if (footnote != null)
          Padding(
            padding: const EdgeInsets.only(top: AppSpacing.s3),
            child: Text(footnote!,
                style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant)),
          ),
      ],
    );
  }
}
