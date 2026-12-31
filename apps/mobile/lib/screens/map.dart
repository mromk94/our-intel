import 'package:flutter/material.dart';

import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/tokens.dart';

/// Intel map — full-screen map of geo-located reports.
/// MapLibre wiring lands in Prompt 09; this screen defines the chrome:
/// filter chips, layer toggle, location pill, marker taps → intel detail.
class MapScreen extends StatelessWidget {
  const MapScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ScreenScaffold(
      title: 'Map',
      actions: [
        IconButton(
          icon: const Icon(Icons.tune),
          tooltip: 'Filter reports',
          onPressed: () => _showFilters(context),
        ),
        IconButton(
          icon: const Icon(Icons.my_location),
          tooltip: 'Center on me',
          onPressed: () {},
        ),
      ],
      child: Stack(
        children: [
          // Placeholder map surface — replaced by MapLibre in Prompt 09.
          Container(
            color: scheme.surfaceContainerHighest.withValues(alpha: 0.4),
            child: Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.map_outlined, size: 48, color: scheme.onSurfaceVariant),
                  const SizedBox(height: AppSpacing.s3),
                  Text('Intel map — Prompt 09',
                      style: AppTypography.meta.copyWith(color: scheme.onSurfaceVariant)),
                  const SizedBox(height: AppSpacing.s2),
                  Text('Markers → report detail. Filter chips → Prompt 09 layers.',
                      style: AppTypography.caption.copyWith(color: scheme.onSurfaceVariant)),
                ],
              ),
            ),
          ),
          Positioned(
            top: AppSpacing.s4,
            left: AppSpacing.s4,
            right: AppSpacing.s4,
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: const [
                  FilterChipOi(label: 'All', active: true),
                  SizedBox(width: AppSpacing.s3),
                  FilterChipOi(label: 'Elections', count: 24),
                  SizedBox(width: AppSpacing.s3),
                  FilterChipOi(label: 'Security'),
                  SizedBox(width: AppSpacing.s3),
                  FilterChipOi(label: 'Weather'),
                  SizedBox(width: AppSpacing.s3),
                  FilterChipOi(label: 'Verified only'),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _showFilters(BuildContext context) {
    showModalBottomSheet(
      context: context,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.s6),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: Theme.of(ctx).colorScheme.outline,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              const SizedBox(height: AppSpacing.s5),
              Text('Filter map reports', style: AppTypography.titleSection),
              const SizedBox(height: AppSpacing.s5),
              Wrap(
                spacing: AppSpacing.s3,
                runSpacing: AppSpacing.s3,
                children: const [
                  FilterChipOi(label: 'Verified only', active: true),
                  FilterChipOi(label: 'Last 24h'),
                  FilterChipOi(label: 'Elections'),
                  FilterChipOi(label: 'Security'),
                  FilterChipOi(label: 'Active incidents'),
                ],
              ),
              const SizedBox(height: AppSpacing.s6),
              SizedBox(
                width: double.infinity,
                child: ElevatedButton(
                  onPressed: () => Navigator.of(ctx).pop(),
                  child: const Text('Apply filters'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
