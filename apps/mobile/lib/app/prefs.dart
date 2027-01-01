import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';

/// Personalization preferences (Prompt 13) — mirrors the web `prefs.ts`.
/// Local-first (SharedPreferences) with a merged-patch sync to
/// user_preferences.personalization when signed in.
class UserPrefs extends ChangeNotifier {
  static final UserPrefs instance = UserPrefs._();
  UserPrefs._();

  static const _key = 'oi_prefs_v1';

  // ---- feed ----
  /// 'for-you' | 'following' | 'global'
  String defaultSegment = 'for-you';
  /// 'ranked' | 'new'
  String defaultSort = 'ranked';
  /// 'comfortable' | 'compact'
  String density = 'comfortable';
  /// 'wifi' | 'always' | 'never'
  String autoplay = 'wifi';
  // ---- interface ----
  /// 'full' | 'reduced' | 'minimal'
  String motion = 'full';
  /// Beginner guidance (hints/tours). Off = experienced mode.
  bool guidance = true;
  // ---- learning (Prompt 18) ----
  /// Features the user has already touched — hints for these stay silent.
  final Set<String> explored = <String>{};

  bool _installed = false;

  Future<void> install() async {
    if (_installed) return;
    _installed = true;
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_key);
    if (raw != null) {
      try {
        _apply(jsonDecode(raw) as Map<String, dynamic>);
      } catch (_) {/* corrupted — defaults */}
    }
    notifyListeners();
  }

  /// Pull the server copy (called after login/me refresh). Server wins.
  Future<void> syncFromServer(Map<String, dynamic>? me) async {
    final p = (me?['preferences'] as Map?)?['personalization'];
    if (p is Map<String, dynamic> && p.isNotEmpty) {
      _apply(p);
      await _saveLocal();
      notifyListeners();
    }
  }

  void _apply(Map<String, dynamic> p) {
    final feed = p['feed'] as Map? ?? const {};
    final ui = p['interface'] as Map? ?? const {};
    defaultSegment = (feed['defaultSegment'] as String?) ?? defaultSegment;
    defaultSort = (feed['defaultSort'] as String?) ?? defaultSort;
    density = (feed['density'] as String?) ?? density;
    autoplay = (feed['autoplay'] as String?) ?? autoplay;
    motion = (ui['motion'] as String?) ?? motion;
    guidance = (ui['guidance'] as bool?) ?? guidance;
    final learn = p['learn'] as Map? ?? const {};
    final ex = learn['explored'];
    if (ex is List) explored.addAll(ex.whereType<String>());
  }

  Map<String, dynamic> _doc() => {
        'feed': {
          'defaultSegment': defaultSegment,
          'defaultSort': defaultSort,
          'density': density,
          'autoplay': autoplay,
        },
        'interface': {'motion': motion, 'guidance': guidance},
        'learn': {'explored': explored.toList()},
      };

  Future<void> _saveLocal() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_key, jsonEncode(_doc()));
  }

  /// Mark a feature as touched — hints for it stop showing (Prompt 18).
  bool isExplored(String feature) => explored.contains(feature);

  Future<void> markExplored(String feature) async {
    if (explored.contains(feature)) return;
    explored.add(feature);
    notifyListeners();
    await _saveLocal();
    if (AuthState.instance.signedIn) {
      await AuthState.instance.call('PATCH', '/v1/users/me/personalization',
          body: {
            'personalization': {
              'learn': {'explored': explored.toList()},
            },
          });
    }
  }

  /// Optimistic local write + server merge-patch (best effort).
  Future<void> update(void Function() fn) async {
    fn();
    notifyListeners();
    await _saveLocal();
    if (AuthState.instance.signedIn) {
      await AuthState.instance
          .call('PATCH', '/v1/users/me/personalization', body: {'personalization': _doc()});
    }
  }
}
