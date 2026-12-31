import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/router.dart';
import '../app/states.dart';
import '../design_system/components.dart';
import '../design_system/tokens.dart';

/// Home feed — three segments: Following / Local / Global.
/// Secondary destinations (search, trends, live, notifications, messages,
/// collections) are reachable from the app bar — no dead ends.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with SingleTickerProviderStateMixin {
  late final TabController _tabs = TabController(length: 3, vsync: this, initialIndex: 1);

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'OUR INTEL',
      actions: [
        IconButton(
          icon: const Icon(Icons.search),
          tooltip: 'Search',
          onPressed: () => context.push(AppRoutes.search),
        ),
        IconButton(
          icon: const Icon(Icons.trending_up),
          tooltip: 'Trends',
          onPressed: () => context.push(AppRoutes.trends),
        ),
        IconButton(
          icon: const Icon(Icons.notifications_outlined),
          tooltip: 'Notifications',
          onPressed: () => context.push(AppRoutes.notifications),
        ),
      ],
      child: Column(
        children: [
          TabBar(
            controller: _tabs,
            dividerColor: Theme.of(context).colorScheme.outline.withValues(alpha: 0.4),
            tabs: const [
              Tab(text: 'Following'),
              Tab(text: 'Local'),
              Tab(text: 'Global'),
            ],
          ),
          Expanded(
            child: TabBarView(
              controller: _tabs,
              children: const [
                _FeedStub(segment: 'following'),
                _FeedStub(segment: 'local'),
                _FeedStub(segment: 'global'),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Feed surface — shape-matched skeleton → content. Demo content stands in
/// for the feed API arriving in Prompt 08.
class _FeedStub extends StatelessWidget {
  const _FeedStub({required this.segment});

  final String segment;

  @override
  Widget build(BuildContext context) {
    // Following feed starts empty — a new user follows nobody yet.
    if (segment == 'following') {
      return EmptyView(
        icon: Icons.people_outline,
        title: 'No reports from people you follow',
        body: 'Follow correspondents and locations to build your feed.',
        actionLabel: 'Browse global feed',
        onAction: () => context.go(AppRoutes.home),
      );
    }
    return ListView.separated(
      padding: const EdgeInsets.all(AppSpacing.s5),
      itemCount: 2,
      separatorBuilder: (_, __) => const SizedBox(height: AppSpacing.s4),
      itemBuilder: (context, i) => IntelCard(
        locationHeader: LocationHeader(
          countryCode: i == 0 ? 'NG' : 'BR',
          country: i == 0 ? 'Nigeria' : 'Brazil',
          region: i == 0 ? 'Lagos' : 'São Paulo',
          categoryLabel: i == 0 ? 'Election' : 'Traffic',
          categoryKey: i == 0 ? 'elections' : 'traffic',
        ),
        author: i == 0 ? 'Adaeze O.' : null,
        relativeTime: i == 0 ? '12m ago' : '1h ago',
        title: i == 0
            ? 'INEC suspends collation in Lagos after ballot-snatching report'
            : null,
        description: i == 0
            ? 'Multiple eyewitness reports describe armed men seizing ballot boxes in Alimosho.'
            : 'Metro line 4 halted between Luz and República — crowds building at platforms.',
        verificationStatus: i == 0 ? 'verified' : 'corroborated',
        incidentStatus: i == 0 ? 'developing' : null,
        stats: i == 0 ? '✓ 48 confirmations · 💬 214 · ▲ 902' : '✓ 6 confirmations · 💬 12',
        onTap: () => context.push(AppRoutes.intel('demo-$i')),
      ),
    );
  }
}
