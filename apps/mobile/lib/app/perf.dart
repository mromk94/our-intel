import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Device capability assessment + adaptive performance profiles (Prompt 10).
///
/// Detects real signals — RAM (/proc/meminfo on Android), CPU cores,
/// raster pixel count, platform version, reduced-motion — never device
/// brand. Classifies into FULL / BALANCED / LITE; user override is
/// persisted ('auto' default — never forces a weaker mode than the
/// device can handle).
enum PerfProfile { full, balanced, lite }
enum PerfMode { auto, full, balanced, lite }

class DeviceCaps {
  int? ramMB;
  int cores = 0;
  int screenPx = 0;
  double dpr = 1;
  String platform = 'unknown';
  bool reduceMotion = false;

  String describe() => [
        if (ramMB != null) '${(ramMB! / 1024).toStringAsFixed(1)}GB memory',
        '$cores cores',
        '${(screenPx / 1e6).toStringAsFixed(1)}MP raster',
        if (reduceMotion) 'reduced motion',
      ].join(' · ');
}

class PerfMonitor extends ChangeNotifier {
  static final PerfMonitor instance = PerfMonitor._();
  PerfMonitor._();

  static const _modeKey = 'oi_perf_mode';

  PerfMode _mode = PerfMode.auto;
  PerfProfile _detected = PerfProfile.full;
  final DeviceCaps caps = DeviceCaps();
  bool _installed = false;

  PerfMode get mode => _mode;
  PerfProfile get detected => _detected;
  PerfProfile get profile =>
      _mode == PerfMode.auto ? _detected : PerfProfile.values[_mode.index - 1];
  bool get isLite => profile == PerfProfile.lite;
  bool get isBalanced => profile == PerfProfile.balanced;
  bool get blurAllowed => profile != PerfProfile.lite;
  double get blurScale => switch (profile) {
        PerfProfile.full => 1,
        PerfProfile.balanced => 0.55,
        PerfProfile.lite => 0,
      };
  bool get ambientAnimate => profile == PerfProfile.full;
  bool get mapLite => isLite;
  /// Image decode cap for feed thumbnails — lite decodes small.
  int? get imageCacheWidth =>
      isLite ? 480 : isBalanced ? 720 : null;

  Future<void> install() async {
    if (_installed) return;
    _installed = true;
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString(_modeKey);
    _mode = PerfMode.values.firstWhere(
      (m) => m.name == saved,
      orElse: () => PerfMode.auto,
    );
    _detect();
    notifyListeners();
  }

  Future<void> setMode(PerfMode mode) async {
    _mode = mode;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_modeKey, mode.name);
    notifyListeners();
  }

  void _detect() {
    caps.platform = Platform.operatingSystem;
    caps.cores = Platform.numberOfProcessors;
    try {
      final view = PlatformDispatcher.instance.views.first;
      caps.dpr = view.devicePixelRatio;
      caps.screenPx = (view.physicalSize.width * view.physicalSize.height).round();
    } catch (_) {/* headless */}
    try {
      caps.reduceMotion =
          PlatformDispatcher.instance.accessibilityFeatures.reduceMotion;
    } catch (_) {/* noop */}
    caps.ramMB = _ramMB();
    _detected = _classify();
  }

  /// Real RAM without a plugin — /proc/meminfo is readable on Android
  /// and Linux. iOS/macOS don't expose it to apps → null (cores+screen
  /// heuristics carry the classification).
  int? _ramMB() {
    try {
      final line = File('/proc/meminfo')
          .readAsLinesSync()
          .firstWhere((l) => l.startsWith('MemTotal'));
      final kb = int.tryParse(line.replaceAll(RegExp(r'[^0-9]'), ''));
      return kb == null ? null : (kb / 1024).round();
    } catch (_) {
      return null;
    }
  }

  /// Score signals → auto profile. ≥4 lite, ≥2 balanced, else full.
  PerfProfile _classify() {
    var score = 0;
    final ram = caps.ramMB;
    if (ram != null) {
      score += ram <= 2048 ? 3 : ram <= 4096 ? 1 : 0;
    }
    score += caps.cores <= 4 ? 2 : caps.cores <= 6 ? 1 : 0;
    if (caps.reduceMotion) score += 2;
    // Big raster on little memory is the classic low-end squeeze.
    if (caps.screenPx > 4_000_000 && (ram == null || ram < 6144)) score += 1;
    return score >= 4
        ? PerfProfile.lite
        : score >= 2
            ? PerfProfile.balanced
            : PerfProfile.full;
  }
}
