import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../design_system/motion.dart';
import '../design_system/showcase.dart';
import '../design_system/tokens.dart';
import '../screens/around.dart';
import '../screens/auth.dart';
import '../screens/briefing.dart';
import '../screens/composer.dart';
import '../screens/home.dart';
import '../screens/incidents.dart';
import '../screens/intel.dart';
import '../screens/learn.dart';
import '../screens/map.dart';
import '../screens/profile.dart';
import '../screens/secondary.dart';
import '../screens/settings.dart';
import '../screens/clips.dart';
import '../screens/onboarding.dart';
import 'shell.dart';

/// Route table — navigation architecture for Prompt 03.
///
/// Primary destinations are StatefulShellRoute branches (state preserved
/// when switching tabs). Everything else pushes on the root navigator.
abstract final class AppRoutes {
  static const home = '/';
  static const map = '/map';
  static const clips = '/clips';
  static const profile = '/profile';

  static const compose = '/compose';
  static String intel(String id) => '/intel/$id';
  static String intelTimeline(String id) => '/intel/$id/timeline';

  static const around = '/around';
  static const incidents = '/incidents';
  static String incidentsRoom(String ref) => '/incidents/$ref';
  static const briefing = '/briefing';
  static const learn = '/learn';
  static const search = '/search';
  static String searchResults(String q) => '/search/results?q=${Uri.encodeQueryComponent(q)}';
  static const trends = '/trends';
  static String topic(String name, {String? categoryId, String? adminAreaId, String? countryId}) {
    final p = <String, String>{'name': name};
    if (categoryId != null) p['categoryId'] = categoryId;
    if (adminAreaId != null) p['adminAreaId'] = adminAreaId;
    if (countryId != null) p['countryId'] = countryId;
    return '/topic?${p.entries.map((e) => '${e.key}=${Uri.encodeQueryComponent(e.value)}').join('&')}';
  }
  static const missions = '/missions';
  static const watchlist = '/watchlist';
  static const live = '/live';
  static const ai = '/ai';
  static const notifications = '/notifications';
  static const messages = '/messages';
  static const collections = '/collections';

  static String publicProfile(String id) => '/user/$id';
  static const editProfile = '/profile/edit';
  static const followers = '/profile/followers';
  static const following = '/profile/following';

  static const settings = '/settings';
  static const settingsAccount = '/settings/account';
  static const settingsPrivacy = '/settings/privacy';
  static const settingsNotifications = '/settings/notifications';
  static const settingsBlocked = '/settings/blocked';
  static const settingsStatus = '/settings/status';
  static const designSystem = '/settings/design-system';

  static const authWelcome = '/auth';
  static const authRegister = '/auth/register';
  static const authLogin = '/auth/login';
  static const authVerifyEmail = '/auth/verify-email';
  static const authVerifyPhone = '/auth/verify-phone';
  static const authRecover = '/auth/recover';
  static const authSetup = '/auth/setup';
}

/// Standard pushed-page transition — fade + gentle rise, spatial continuity.
CustomTransitionPage<void> _oiPage(Widget child) => CustomTransitionPage(
      child: child,
      transitionDuration: AppMotion.normal,
      reverseTransitionDuration: AppMotion.fast,
      transitionsBuilder: (context, animation, secondaryAnimation, child) =>
          OiPageTransition(animation: animation, child: child),
    );

final appRouter = GoRouter(
  initialLocation: AppRoutes.home,
  routes: [
    // ---- Primary destinations (tab-preserving shell) ----
    StatefulShellRoute.indexedStack(
      builder: (context, state, shell) => AppShell(navigationShell: shell),
      branches: [
        StatefulShellBranch(routes: [
          GoRoute(path: AppRoutes.home, pageBuilder: (_, __) => _oiPage(const HomeScreen())),
        ]),
        StatefulShellBranch(routes: [
          GoRoute(path: AppRoutes.map, pageBuilder: (_, __) => _oiPage(const MapScreen())),
        ]),
        StatefulShellBranch(routes: [
          GoRoute(path: AppRoutes.clips, pageBuilder: (_, __) => _oiPage(const ClipsScreen())),
        ]),
        StatefulShellBranch(routes: [
          GoRoute(path: AppRoutes.profile, pageBuilder: (_, __) => _oiPage(const ProfileScreen())),
        ]),
      ],
    ),

    // ---- Report composer (modal flow, never loses draft state) ----
    GoRoute(
      path: AppRoutes.compose,
      pageBuilder: (context, state) => const MaterialPage(
        fullscreenDialog: true,
        child: ReportComposerScreen(),
      ),
    ),

    // ---- Intel detail + timeline ----
    GoRoute(
      path: '/intel/:id',
      pageBuilder: (_, s) => _oiPage(IntelDetailScreen(intelId: s.pathParameters['id']!)),
    ),
    GoRoute(
      path: '/intel/:id/timeline',
      pageBuilder: (_, s) => _oiPage(IntelTimelineScreen(intelId: s.pathParameters['id']!)),
    ),

    // ---- Secondary destinations ----
    GoRoute(
      path: AppRoutes.around,
      pageBuilder: (_, s) => _oiPage(
          AroundScreen(initialMode: s.uri.queryParameters['mode'])),
    ),
    GoRoute(path: AppRoutes.incidents, pageBuilder: (_, __) => _oiPage(const IncidentsScreen())),
    GoRoute(path: AppRoutes.briefing, pageBuilder: (_, __) => _oiPage(const BriefingScreen())),
    GoRoute(path: AppRoutes.learn, pageBuilder: (_, __) => _oiPage(const LearnScreen())),
    GoRoute(
      path: '/incidents/:id',
      pageBuilder: (_, s) => _oiPage(IncidentRoomScreen(incidentId: s.pathParameters['id']!)),
    ),
    GoRoute(path: AppRoutes.search, pageBuilder: (_, __) => _oiPage(const SearchScreen())),
    GoRoute(
      path: '/search/results',
      pageBuilder: (_, s) => _oiPage(SearchResultsScreen(query: s.uri.queryParameters['q'] ?? '')),
    ),
    GoRoute(path: AppRoutes.trends, pageBuilder: (_, __) => _oiPage(const TrendsScreen())),
    GoRoute(
      path: '/topic',
      pageBuilder: (_, s) => _oiPage(TopicReportsScreen(
        name: s.uri.queryParameters['name'] ?? 'Topic',
        categoryId: s.uri.queryParameters['categoryId'],
        adminAreaId: s.uri.queryParameters['adminAreaId'],
        countryId: s.uri.queryParameters['countryId'],
      )),
    ),
    GoRoute(path: AppRoutes.missions, pageBuilder: (_, __) => _oiPage(const MissionsScreen())),
    GoRoute(path: AppRoutes.watchlist, pageBuilder: (_, __) => _oiPage(const WatchlistScreen())),
    GoRoute(path: AppRoutes.live, pageBuilder: (_, __) => _oiPage(const LiveDiscoveryScreen())),
    GoRoute(path: AppRoutes.ai, pageBuilder: (_, __) => _oiPage(const AiAssistantScreen())),
    GoRoute(
      path: '/live/:id',
      pageBuilder: (_, s) => _oiPage(LiveRoomScreen(broadcastId: s.pathParameters['id']!)),
    ),
    GoRoute(path: AppRoutes.notifications, pageBuilder: (_, __) => _oiPage(const NotificationsScreen())),
    GoRoute(path: AppRoutes.messages, pageBuilder: (_, __) => _oiPage(const MessagesScreen())),
    GoRoute(path: AppRoutes.collections, pageBuilder: (_, __) => _oiPage(const CollectionsScreen())),

    // ---- User experience ----
    GoRoute(
      path: '/user/:id',
      pageBuilder: (_, s) => _oiPage(PublicProfileScreen(userId: s.pathParameters['id']!)),
    ),
    GoRoute(path: AppRoutes.editProfile, pageBuilder: (_, __) => _oiPage(const EditProfileScreen())),
    GoRoute(path: AppRoutes.followers, builder: (_, __) => const FollowListScreen(kind: 'followers')),
    GoRoute(path: AppRoutes.following, builder: (_, __) => const FollowListScreen(kind: 'following')),

    // ---- Settings ----
    GoRoute(path: AppRoutes.settings, pageBuilder: (_, __) => _oiPage(const SettingsScreen())),
    GoRoute(path: AppRoutes.settingsAccount, pageBuilder: (_, __) => _oiPage(const AccountSettingsScreen())),
    GoRoute(path: AppRoutes.settingsPrivacy, pageBuilder: (_, __) => _oiPage(const PrivacySettingsScreen())),
    GoRoute(
      path: AppRoutes.settingsNotifications,
      pageBuilder: (_, __) => _oiPage(const NotificationSettingsScreen()),
    ),
    GoRoute(path: AppRoutes.settingsBlocked, pageBuilder: (_, __) => _oiPage(const BlockedAccountsScreen())),
    GoRoute(path: AppRoutes.settingsStatus, pageBuilder: (_, __) => _oiPage(const BackendStatusScreen())),
    GoRoute(path: AppRoutes.designSystem, pageBuilder: (_, __) => _oiPage(const DesignSystemScreen())),

    // ---- First-run onboarding (skippable, shown once) ----
    GoRoute(path: '/onboarding', pageBuilder: (_, __) => _oiPage(const OnboardingScreen())),

    // ---- Authentication ----
    GoRoute(path: AppRoutes.authWelcome, pageBuilder: (_, __) => _oiPage(const WelcomeScreen())),
    GoRoute(path: AppRoutes.authRegister, pageBuilder: (_, __) => _oiPage(const RegisterScreen())),
    GoRoute(path: AppRoutes.authLogin, pageBuilder: (_, __) => _oiPage(const LoginScreen())),
    GoRoute(
      path: AppRoutes.authVerifyEmail,
      builder: (_, __) => const VerifyScreen(channel: 'email'),
    ),
    GoRoute(
      path: AppRoutes.authVerifyPhone,
      builder: (_, __) => const VerifyScreen(channel: 'phone'),
    ),
    GoRoute(path: AppRoutes.authRecover, pageBuilder: (_, __) => _oiPage(const RecoverScreen())),
    GoRoute(path: AppRoutes.authSetup, pageBuilder: (_, __) => _oiPage(const AccountSetupScreen())),
  ],
);
