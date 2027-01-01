import 'dart:async';
import 'dart:math';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Network-quality monitor (Prompt 09) — combines platform connectivity
/// with observed request latency/failure rates. Never assumes a connected
/// transport means working internet, or that Wi-Fi means fast.
enum NetQuality { excellent, good, limited, poor, offline, unknown }

class NetMonitor extends ChangeNotifier {
  static final NetMonitor instance = NetMonitor._();
  NetMonitor._();

  static const _saverKey = 'oi_data_saver';
  static const _maxSamples = 20;
  static const _windowMs = 90000;

  NetQuality _quality = NetQuality.unknown;
  bool _dataSaver = false;
  bool _installed = false;
  bool _transportDown = false;
  final List<({int t, int ms, bool ok})> _samples = [];

  NetQuality get quality => _quality;
  bool get dataSaver => _dataSaver;

  /// True when media should defer to text-first loading.
  bool get constrained =>
      _dataSaver ||
      _quality == NetQuality.poor ||
      _quality == NetQuality.limited ||
      _quality == NetQuality.offline;

  /// Suggested per-attempt timeout — shorter on bad links.
  Duration get timeout => Duration(milliseconds: constrained ? 6000 : 12000);

  Future<void> install() async {
    if (_installed) return;
    _installed = true;
    final prefs = await SharedPreferences.getInstance();
    _dataSaver = prefs.getBool(_saverKey) ?? false;

    final conn = Connectivity();
    _transportDown = (await conn.checkConnectivity())
        .contains(ConnectivityResult.none);
    Connectivity().onConnectivityChanged.listen((results) {
      _transportDown = results.contains(ConnectivityResult.none);
      _recheck();
    });
    _recheck();
  }

  Future<void> setDataSaver(bool on) async {
    _dataSaver = on;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_saverKey, on);
    notifyListeners();
  }

  /// Record an observed request outcome — the honest half of the picture.
  void record(int ms, bool ok) {
    final now = DateTime.now().millisecondsSinceEpoch;
    _samples.removeWhere((s) => now - s.t > _windowMs);
    _samples.add((t: now, ms: ms, ok: ok));
    if (_samples.length > _maxSamples) _samples.removeAt(0);
    _recheck();
  }

  void _recheck() {
    final next = _classify();
    if (next != _quality) {
      _quality = next;
      notifyListeners();
    }
  }

  NetQuality _classify() {
    if (_transportDown) return NetQuality.offline;
    if (_samples.length >= 3 &&
        _samples.where((s) => !s.ok).length / _samples.length >= 0.6) {
      return NetQuality.offline; // connected but nothing actually works
    }
    final p75 = _p75();
    if (p75 > 4000) return NetQuality.poor;
    if (p75 > 1200) return NetQuality.limited;
    if (_samples.isEmpty) return NetQuality.unknown;
    if (p75 > 0 && p75 <= 400) return NetQuality.excellent;
    return NetQuality.good;
  }

  int _p75() {
    final ok = _samples.where((s) => s.ok).map((s) => s.ms).toList()..sort();
    if (ok.isEmpty) return 0;
    return ok[min(ok.length - 1, (ok.length * 0.75).floor())];
  }
}

/// Exponential backoff + jitter + retry limits; 4xx is permanent, never retried.
Future<T> withRetry<T>(
  Future<T> Function() fn,
  bool Function(T) retryable, {
  int attempts = 3,
}) async {
  late T last;
  for (var i = 0; i < attempts; i++) {
    last = await fn();
    if (!retryable(last)) return last;
    if (i < attempts - 1) {
      final base = min(300 * pow(2, i).toInt(), 4000);
      await Future<void>.delayed(
          Duration(milliseconds: (base * (0.6 + Random().nextDouble() * 0.8)).round()));
    }
  }
  return last;
}
