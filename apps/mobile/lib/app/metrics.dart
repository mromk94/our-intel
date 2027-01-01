import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'api.dart';

/// Client performance telemetry — mirrors the web `metrics.ts`. Buffers small
/// events (api latency, startup marks, errors), flushes to /v1/telemetry on a
/// 30s cadence. Best-effort only: failures are swallowed, never retried hard.
class Metrics {
  static final Metrics instance = Metrics._();
  Metrics._();

  final List<Map<String, Object?>> _buf = [];
  static const _cap = 200;
  int _t0 = 0;
  bool _installed = false;

  void install() {
    if (_installed) return;
    _installed = true;
    _t0 = DateTime.now().millisecondsSinceEpoch;
    // Lives for the app's lifetime — no cancellation needed on a singleton.
    Timer.periodic(const Duration(seconds: 30), (_) => flush());
  }

  int get nowMs => DateTime.now().millisecondsSinceEpoch - _t0;

  void mark(String name, [int? ms]) =>
      _push('mark', name, ms ?? nowMs, true);

  void api(String name, int ms, bool ok) => _push('api', name, ms, ok);

  void error(String name) => _push('error', name, null, false);

  void _push(String type, String name, int? ms, bool ok) {
    _buf.add({
      'type': type,
      'name': name.length > 96 ? name.substring(0, 96) : name,
      if (ms != null) 'ms': ms,
      'ok': ok,
      'ts': DateTime.now().millisecondsSinceEpoch,
    });
    if (_buf.length > _cap) _buf.removeAt(0);
  }

  Future<void> flush() async {
    if (_buf.isEmpty) return;
    final batch = List<Map<String, Object?>>.from(_buf);
    _buf.clear();
    try {
      await http
          .post(
            Uri.parse('$kApiBase/v1/telemetry'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'platform': Platform.isAndroid ? 'android' : 'ios',
              'events': batch,
            }),
          )
          .timeout(const Duration(seconds: 5));
    } catch (e) {
      // Telemetry must never break the app — drop the batch, log in debug.
      debugPrint('metrics flush failed: $e');
    }
  }
}

/// Telemetry-safe request name — ids normalized to bound cardinality.
String metricName(String method, String path) {
  var p = path.split('?').first;
  p = p.replaceAll(RegExp(r'[0-9a-fA-F]{8}-[0-9a-fA-F-]{8,}'), ':id');
  p = p.replaceAll(RegExp(r'[0-9a-fA-F]{20,}'), ':id');
  p = p.replaceAll(RegExp(r'/\d+'), '/:n');
  final s = '$method $p';
  return s.length > 96 ? s.substring(0, 96) : s;
}
