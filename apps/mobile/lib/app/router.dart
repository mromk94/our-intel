import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../design_system/showcase.dart';
import '../screens/auth.dart';
import '../screens/composer.dart';
import '../screens/home.dart';
import '../screens/intel.dart';
import '../screens/map.dart';
import '../screens/profile.dart';
import '../screens/secondary.dart';
import '../screens/settings.dart';
import '../screens/clips.dart';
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

  static const search = '/search';
  static String searchResults(String q) => '/search/results?q=${Uri.encodeQueryComponent(q)}';
  static const trends = '/trends';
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

final appRouter = GoRouter(
  initialLocation: AppRoutes.home,
  routes: [
    // ---- Primary destinations (tab-preserving shell) ----
    StatefulShellRoute.indexedStack(
      builder: (context, state, shell) => AppShell(navigationShell: shell),
      branches: [
        StatefulShellBranch(routes: [
          GoRoute(path: AppRoutes.home, builder: (_, __) => const HomeScreen()),
        ]),
        StatefulShellBranch(routes: [
          GoRoute(path: AppRoutes.map, builder: (_, __) => const MapScreen()),
        ]),
        StatefulShellBranch(routes: [
          GoRoute(path: AppRoutes.clips, builder: (_, __) => const ClipsScreen()),
        ]),
        StatefulShellBranch(routes: [
          GoRoute(path: AppRoutes.profile, builder: (_, __) => const ProfileScreen()),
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
      builder: (_, s) => IntelDetailScreen(intelId: s.pathParameters['id']!),
    ),
    GoRoute(
      path: '/intel/:id/timeline',
      builder: (_, s) => IntelTimelineScreen(intelId: s.pathParameters['id']!),
    ),

    // ---- Secondary destinations ----
    GoRoute(path: AppRoutes.search, builder: (_, __) => const SearchScreen()),
    GoRoute(
      path: '/search/results',
      builder: (_, s) => SearchResultsScreen(query: s.uri.queryParameters['q'] ?? ''),
    ),
    GoRoute(path: AppRoutes.trends, builder: (_, __) => const TrendsScreen()),
    GoRoute(path: AppRoutes.live, builder: (_, __) => const LiveDiscoveryScreen()),
    GoRoute(path: AppRoutes.ai, builder: (_, __) => const AiAssistantScreen()),
    GoRoute(
      path: '/live/:id',
      builder: (_, s) => LiveRoomScreen(broadcastId: s.pathParameters['id']!),
    ),
    GoRoute(path: AppRoutes.notifications, builder: (_, __) => const NotificationsScreen()),
    GoRoute(path: AppRoutes.messages, builder: (_, __) => const MessagesScreen()),
    GoRoute(path: AppRoutes.collections, builder: (_, __) => const CollectionsScreen()),

    // ---- User experience ----
    GoRoute(
      path: '/user/:id',
      builder: (_, s) => PublicProfileScreen(userId: s.pathParameters['id']!),
    ),
    GoRoute(path: AppRoutes.editProfile, builder: (_, __) => const EditProfileScreen()),
    GoRoute(path: AppRoutes.followers, builder: (_, __) => const FollowListScreen(kind: 'followers')),
    GoRoute(path: AppRoutes.following, builder: (_, __) => const FollowListScreen(kind: 'following')),

    // ---- Settings ----
    GoRoute(path: AppRoutes.settings, builder: (_, __) => const SettingsScreen()),
    GoRoute(path: AppRoutes.settingsAccount, builder: (_, __) => const AccountSettingsScreen()),
    GoRoute(path: AppRoutes.settingsPrivacy, builder: (_, __) => const PrivacySettingsScreen()),
    GoRoute(
      path: AppRoutes.settingsNotifications,
      builder: (_, __) => const NotificationSettingsScreen(),
    ),
    GoRoute(path: AppRoutes.settingsBlocked, builder: (_, __) => const BlockedAccountsScreen()),
    GoRoute(path: AppRoutes.settingsStatus, builder: (_, __) => const BackendStatusScreen()),
    GoRoute(path: AppRoutes.designSystem, builder: (_, __) => const DesignSystemScreen()),

    // ---- Authentication ----
    GoRoute(path: AppRoutes.authWelcome, builder: (_, __) => const WelcomeScreen()),
    GoRoute(path: AppRoutes.authRegister, builder: (_, __) => const RegisterScreen()),
    GoRoute(path: AppRoutes.authLogin, builder: (_, __) => const LoginScreen()),
    GoRoute(
      path: AppRoutes.authVerifyEmail,
      builder: (_, __) => const VerifyScreen(channel: 'email'),
    ),
    GoRoute(
      path: AppRoutes.authVerifyPhone,
      builder: (_, __) => const VerifyScreen(channel: 'phone'),
    ),
    GoRoute(path: AppRoutes.authRecover, builder: (_, __) => const RecoverScreen()),
    GoRoute(path: AppRoutes.authSetup, builder: (_, __) => const AccountSetupScreen()),
  ],
);
