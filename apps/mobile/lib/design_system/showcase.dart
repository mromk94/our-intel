import 'package:flutter/material.dart';

import 'components.dart';
import 'tokens.dart';

/// Component showcase — mirrors /design-system on web. Every shipped widget
/// with variants and states on one scrollable screen.
class DesignSystemScreen extends StatefulWidget {
  const DesignSystemScreen({super.key});

  @override
  State<DesignSystemScreen> createState() => _DesignSystemScreenState();
}

class _DesignSystemScreenState extends State<DesignSystemScreen> {
  int _navIndex = 0;
  bool _chipOn = true;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: const Text('Design system')),
      body: ListView(
        padding: const EdgeInsets.all(AppSpacing.s6),
        children: [
          _section('Typography', [
            Text('Display — The world, reported by the people living in it.',
                style: AppTypography.display),
            Text('Screen title — Lagos election watch', style: AppTypography.titleScreen),
            Text('Section title — Trending reports', style: AppTypography.titleSection),
            Text('Card title — INEC suspends collation', style: AppTypography.titleCard),
            Text('Body — Residents of Ikeja report delays…', style: AppTypography.body),
            Text('Metadata — 12m ago · 1.2k views · 3 sources',
                style: AppTypography.meta.copyWith(color: scheme.onSurfaceVariant)),
            Text('CAPTION — SUBMITTED BY FIELD CORRESPONDENT', style: AppTypography.overline),
            Text('48,291', style: AppTypography.stat),
          ]),
          _section('Buttons', [
            Wrap(
              spacing: AppSpacing.s3,
              runSpacing: AppSpacing.s3,
              children: [
                ElevatedButton(onPressed: () {}, child: const Text('Primary')),
                OutlinedButton(onPressed: () {}, child: const Text('Secondary')),
                TextButton(onPressed: () {}, child: const Text('Ghost')),
                ElevatedButton(
                  onPressed: () {},
                  style: ElevatedButton.styleFrom(backgroundColor: scheme.error),
                  child: const Text('Danger'),
                ),
                ElevatedButton(onPressed: null, child: const Text('Disabled')),
              ],
            ),
          ]),
          _section('Inputs', [
            const TextField(
              decoration: InputDecoration(labelText: 'Display name', hintText: 'Your name'),
            ),
            const TextField(
              decoration: InputDecoration(
                prefixIcon: Icon(Icons.search),
                hintText: 'Search reports, places, people…',
              ),
            ),
          ]),
          _section('Flags, pills, badges, status', [
            Wrap(
              spacing: AppSpacing.s3,
              runSpacing: AppSpacing.s3,
              children: [
                const LocationPill(countryCode: 'NG', label: 'Nigeria · Lagos'),
                const LocationPill(countryCode: 'BR', label: 'Brazil · São Paulo', accent: true),
                const LocationPill(countryCode: 'IN', label: 'India · Mumbai'),
                FilterChipOi(
                  label: 'Elections',
                  active: _chipOn,
                  count: 24,
                  onTap: () => setState(() => _chipOn = !_chipOn),
                ),
                const FilterChipOi(label: 'Lagos'),
              ],
            ),
            const Wrap(
              spacing: AppSpacing.s3,
              runSpacing: AppSpacing.s3,
              children: [
                VerificationBadge(status: 'verified'),
                VerificationBadge(status: 'corroborated'),
                VerificationBadge(status: 'unverified'),
                VerificationBadge(status: 'disputed'),
                VerificationBadge(status: 'falseOrRetracted'),
              ],
            ),
            const Wrap(
              spacing: AppSpacing.s6,
              children: [
                StatusIndicator(status: 'active'),
                StatusIndicator(status: 'developing'),
                StatusIndicator(status: 'resolved'),
                StatusIndicator(status: 'closed'),
              ],
            ),
          ]),
          _section('Location header (signature)', [
            const Card(
              child: Padding(
                padding: EdgeInsets.all(AppSpacing.s5),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    LocationHeader(
                      countryCode: 'NG',
                      country: 'Nigeria',
                      region: 'Lagos',
                      categoryLabel: 'Election',
                      categoryKey: 'elections',
                    ),
                    SizedBox(height: AppSpacing.s4),
                    LocationHeader(
                      countryCode: 'BR',
                      country: 'Brazil',
                      region: 'São Paulo',
                      locality: 'Pinheiros',
                      categoryLabel: 'Traffic',
                      categoryKey: 'traffic',
                    ),
                  ],
                ),
              ),
            ),
          ]),
          _section('Cards', [
            IntelCard(
              locationHeader: const LocationHeader(
                countryCode: 'NG',
                country: 'Nigeria',
                region: 'Lagos',
                categoryLabel: 'Election',
                categoryKey: 'elections',
              ),
              author: 'Adaeze O.',
              relativeTime: '12m ago',
              title: 'INEC suspends collation in Lagos after ballot-snatching report',
              description:
                  'Multiple eyewitness reports describe armed men seizing ballot boxes in Alimosho.',
              verificationStatus: 'verified',
              incidentStatus: 'developing',
              stats: '✓ 48 confirmations · ↻ 3 updates · 💬 214 · ▲ 902',
              onTap: () {},
            ),
            const SizedBox(height: AppSpacing.s4),
            const ProfileCard(
              name: 'Adaeze Okonkwo',
              handle: 'adaeze_field',
              meta: 'Lagos, Nigeria · 342 reports',
              verified: true,
            ),
          ]),
          _section('Skeleton', [
            const OiSkeleton(width: 180, height: 16),
            const SizedBox(height: AppSpacing.s3),
            const OiSkeleton(width: 120, height: 12),
            const SizedBox(height: AppSpacing.s3),
            const OiSkeleton(height: 100),
          ]),
        ],
      ),
      bottomNavigationBar: BottomNavigationBar(
        currentIndex: _navIndex,
        onTap: (i) => setState(() => _navIndex = i),
        items: const [
          BottomNavigationBarItem(icon: Icon(Icons.newspaper), label: 'Feed'),
          BottomNavigationBarItem(icon: Icon(Icons.map), label: 'Map'),
          BottomNavigationBarItem(icon: Icon(Icons.notifications), label: 'Alerts'),
          BottomNavigationBarItem(icon: Icon(Icons.person), label: 'You'),
        ],
      ),
      floatingActionButton: FloatingActionButton(
        onPressed: () {},
        tooltip: 'Report',
        child: const Icon(Icons.add),
      ),
    );
  }

  Widget _section(String title, List<Widget> children) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: AppSpacing.s8, bottom: AppSpacing.s4),
          child: Text(title.toUpperCase(), style: AppTypography.overline),
        ),
        ...children.expand((w) => [w, const SizedBox(height: AppSpacing.s3)]),
      ],
    );
  }
}
