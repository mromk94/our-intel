import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/tokens.dart';

/// Search — entry surface: field + recent + trending places.
class SearchScreen extends StatelessWidget {
  const SearchScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Search',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: [
          TextField(
            autofocus: true,
            decoration: const InputDecoration(
              prefixIcon: Icon(Icons.search),
              hintText: 'Reports, places, people…',
            ),
            onSubmitted: (q) =>
                q.trim().isNotEmpty ? context.push(AppRoutes.searchResults(q)) : null,
          ),
          const SizedBox(height: AppSpacing.s6),
          Text('TRENDING PLACES', style: AppTypography.overline),
          const SizedBox(height: AppSpacing.s3),
          const Wrap(
            spacing: AppSpacing.s3,
            runSpacing: AppSpacing.s3,
            children: [
              LocationPill(countryCode: 'NG', label: 'Nigeria · Lagos'),
              LocationPill(countryCode: 'BR', label: 'Brazil · São Paulo'),
              LocationPill(countryCode: 'IN', label: 'India · Mumbai'),
            ],
          ),
        ],
      ),
    );
  }
}

/// Search results — tabbed: Reports / People / Places.
class SearchResultsScreen extends StatelessWidget {
  const SearchResultsScreen({super.key, required this.query});

  final String query;

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 3,
      child: ScreenScaffold(
        title: '“$query”',
        child: Column(
          children: [
            const TabBar(tabs: [Tab(text: 'Reports'), Tab(text: 'People'), Tab(text: 'Places')]),
            Expanded(
              child: TabBarView(
                children: [
                  ListView(
                    padding: const EdgeInsets.all(AppSpacing.s5),
                    children: [
                      IntelCard(
                        locationHeader: const LocationHeader(
                          countryCode: 'NG',
                          country: 'Nigeria',
                          region: 'Lagos',
                          categoryLabel: 'Election',
                          categoryKey: 'elections',
                        ),
                        relativeTime: '12m ago',
                        description: 'Result for “$query” — feed wiring arrives in Prompt 08.',
                        verificationStatus: 'verified',
                        onTap: () => context.push(AppRoutes.intel('demo-0')),
                      ),
                    ],
                  ),
                  ListView(
                    padding: const EdgeInsets.all(AppSpacing.s5),
                    children: [
                      ProfileCard(
                        name: 'Adaeze Okonkwo',
                        handle: 'adaeze_field',
                        meta: 'Lagos, Nigeria',
                        verified: true,
                        onTap: () => context.push(AppRoutes.publicProfile('adaeze_field')),
                      ),
                    ],
                  ),
                  const EmptyView(
                    icon: Icons.place_outlined,
                    title: 'No places found',
                    body: 'Try a broader name — search covers areas the geography layer knows.',
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Trends — trending topics, places, categories (Intel Pulse, Prompt 11).
class TrendsScreen extends StatelessWidget {
  const TrendsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final items = [
      ('Lagos election', 'Elections · Nigeria', 1284),
      ('Metro disruption', 'Infrastructure · Brazil', 412),
      ('Cyclone watch', 'Weather · Bay of Bengal', 386),
    ];
    return ScreenScaffold(
      title: 'Trends',
      actions: [
        IconButton(
          icon: const Icon(Icons.live_tv_outlined),
          tooltip: 'Intel Live',
          onPressed: () => context.push(AppRoutes.live),
        ),
      ],
      child: ListView.separated(
        padding: const EdgeInsets.all(AppSpacing.s5),
        itemCount: items.length,
        separatorBuilder: (_, __) => const Divider(height: AppSpacing.s6),
        itemBuilder: (context, i) {
          final (title, meta, count) = items[i];
          return ListTile(
            contentPadding: EdgeInsets.zero,
            leading: Text('${i + 1}', style: AppTypography.titleScreen),
            title: Text(title, style: AppTypography.titleCard),
            subtitle: Text(meta, style: AppTypography.caption),
            trailing: Text('$count', style: AppTypography.statSmall),
            onTap: () => context.push(AppRoutes.searchResults(title)),
          );
        },
      ),
    );
  }
}

/// Intel Live discovery — live/breaking coverage (Prompt 16+, post-MVP shell).
class LiveDiscoveryScreen extends StatelessWidget {
  const LiveDiscoveryScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const ScreenScaffold(
      title: 'Intel Live',
      child: EmptyView(
        icon: Icons.live_tv_outlined,
        title: 'Nothing live right now',
        body: 'Live coverage of major developing events appears here. '
            'This surface is reserved — the Live feature ships post-MVP.',
      ),
    );
  }
}

/// Notifications — grouped: report updates, confirmations, follows, system.
class NotificationsScreen extends StatelessWidget {
  const NotificationsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final items = [
      (Icons.check_circle_outline, '48 confirmations on your report in Lagos', '12m'),
      (Icons.article_outlined, 'Update: INEC released a statement', '1h'),
      (Icons.person_add_alt, '@chidi started following you', '3h'),
    ];
    return ScreenScaffold(
      title: 'Notifications',
      empty: const EmptyView(
        icon: Icons.notifications_none,
        title: 'All caught up',
        body: 'Report updates, confirmations and follows appear here.',
      ),
      child: ListView.separated(
        padding: const EdgeInsets.all(AppSpacing.s5),
        itemCount: items.length,
        separatorBuilder: (_, __) => const Divider(height: AppSpacing.s5),
        itemBuilder: (context, i) {
          final (icon, text, time) = items[i];
          return ListTile(
            contentPadding: EdgeInsets.zero,
            leading: Icon(icon, size: 20, color: Theme.of(context).colorScheme.primary),
            title: Text(text, style: AppTypography.bodySmall),
            trailing: Text(time, style: AppTypography.caption),
            onTap: () => context.push(AppRoutes.intel('demo-0')),
          );
        },
      ),
    );
  }
}

/// Messages — direct threads between users.
class MessagesScreen extends StatelessWidget {
  const MessagesScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const ScreenScaffold(
      title: 'Messages',
      child: EmptyView(
        icon: Icons.chat_bubble_outline,
        title: 'No conversations yet',
        body: 'Message correspondents directly — threads with field sources '
            'are private and encrypted at rest.',
      ),
    );
  }
}

/// Collections — saved reports (personal + followed-area collections).
class CollectionsScreen extends StatelessWidget {
  const CollectionsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Collections',
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.s5),
        children: const [
          _CollectionTile(name: 'Saved reports', count: 3, icon: Icons.bookmark_outline),
          _CollectionTile(name: 'Lagos election watch', count: 12, icon: Icons.folder_outlined),
        ],
      ),
    );
  }
}

class _CollectionTile extends StatelessWidget {
  const _CollectionTile({required this.name, required this.count, required this.icon});

  final String name;
  final int count;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: Icon(icon, color: Theme.of(context).colorScheme.primary),
      title: Text(name, style: AppTypography.titleCard),
      subtitle: Text('$count items', style: AppTypography.caption),
      trailing: const Icon(Icons.chevron_right),
      onTap: () => context.push(AppRoutes.searchResults(name)),
    );
  }
}
