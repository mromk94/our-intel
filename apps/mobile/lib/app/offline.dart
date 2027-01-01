import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';

/// Local-first layer (Prompt 09) — content cache + offline report outbox.
/// Mirrors the web implementation: cached content is timestamped and
/// labelled; a queued report only shows "published" after backend
/// confirmation.

// ---------------------------------------------------------------------------
// Content cache — small JSON payloads in SharedPreferences.

class Cached {
  final int savedAt;
  final dynamic data;
  const Cached(this.savedAt, this.data);
}

Future<void> cacheSet(String key, dynamic data) async {
  try {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('oi-cache-$key',
        jsonEncode({'savedAt': DateTime.now().millisecondsSinceEpoch, 'data': data}));
  } catch (_) {/* quota — best effort */}
}

Future<Cached?> cacheGet(String key) async {
  try {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString('oi-cache-$key');
    if (raw == null) return null;
    final j = jsonDecode(raw) as Map<String, dynamic>;
    return Cached(j['savedAt'] as int, j['data']);
  } catch (_) {
    return null;
  }
}

String cacheAge(int savedAt) {
  final m = (DateTime.now().millisecondsSinceEpoch - savedAt) ~/ 60000;
  if (m < 1) return 'just now';
  if (m < 60) return '${m}m ago';
  final h = m ~/ 60;
  if (h < 48) return '${h}h ago';
  return '${h ~/ 24}d ago';
}

// ---------------------------------------------------------------------------
// Outbox — queued offline submissions.

class OutboxItem {
  String id;
  String idempotencyKey;
  int createdAt;
  String status; // saved | queued | uploading | failed | published
  Map<String, dynamic> report;
  List<String> mediaPaths;
  List<String> mediaNames;
  String? error;
  String? publicRef;

  OutboxItem({
    required this.id,
    required this.idempotencyKey,
    required this.createdAt,
    required this.status,
    required this.report,
    required this.mediaPaths,
    required this.mediaNames,
    this.error,
    this.publicRef,
  });

  Map<String, dynamic> toJson() => {
        'id': id,
        'idempotencyKey': idempotencyKey,
        'createdAt': createdAt,
        'status': status,
        'report': report,
        'mediaPaths': mediaPaths,
        'mediaNames': mediaNames,
        'error': error,
        'publicRef': publicRef,
      };

  factory OutboxItem.fromJson(Map<String, dynamic> j) => OutboxItem(
        id: j['id'] as String,
        idempotencyKey: j['idempotencyKey'] as String,
        createdAt: j['createdAt'] as int,
        status: j['status'] as String,
        report: Map<String, dynamic>.from(j['report'] as Map),
        mediaPaths: List<String>.from(j['mediaPaths'] as List? ?? []),
        mediaNames: List<String>.from(j['mediaNames'] as List? ?? []),
        error: j['error'] as String?,
        publicRef: j['publicRef'] as String?,
      );
}

class Outbox extends ChangeNotifier {
  static final Outbox instance = Outbox._();
  Outbox._();

  static const _key = 'oi-outbox';
  List<OutboxItem> _items = [];
  bool _flushing = false;

  List<OutboxItem> get items => List.unmodifiable(_items);
  int get pendingCount => _items.where((i) => i.status != 'published').length;

  Future<void> load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_key);
      _items = raw == null
          ? []
          : (jsonDecode(raw) as List)
              .map((e) => OutboxItem.fromJson(Map<String, dynamic>.from(e as Map)))
              .toList();
    } catch (_) {
      _items = [];
    }
    notifyListeners();
  }

  Future<void> _save() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_key, jsonEncode(_items.map((i) => i.toJson()).toList()));
    } catch (_) {/* ignore */}
    notifyListeners();
  }

  /// Queue a report for later sync — text always, media when files persist.
  Future<OutboxItem> enqueue(
      Map<String, dynamic> report, List<({String name, List<int> bytes})> media) async {
    final item = OutboxItem(
      id: DateTime.now().millisecondsSinceEpoch.toString(),
      idempotencyKey:
          '${DateTime.now().millisecondsSinceEpoch}-${DateTime.now().microsecondsSinceEpoch}',
      createdAt: DateTime.now().millisecondsSinceEpoch,
      status: 'queued',
      report: report,
      mediaPaths: [],
      mediaNames: media.map((m) => m.name).toList(),
    );
    try {
      final dir = await getApplicationDocumentsDirectory();
      for (var i = 0; i < media.length; i++) {
        final f = File('${dir.path}/oi-ob-${item.id}-$i');
        await f.writeAsBytes(media[i].bytes, flush: true);
        item.mediaPaths.add(f.path);
      }
    } catch (_) {/* media best-effort */}
    _items = [..._items, item];
    await _save();
    return item;
  }

  Future<void> remove(String id) async {
    _items = _items.where((i) => i.id != id).toList();
    await _save();
  }

  /// Flush — revalidates auth, re-uploads media via sign→PUT→complete,
  /// publishes once per item. Permanent 4xx → failed (no retry loop).
  Future<int> flush() async {
    if (_flushing) return 0;
    _flushing = true;
    var sent = 0;
    try {
      if (AuthState.instance.token == null) return 0;
      final pending =
          _items.where((i) => i.status == 'queued' || i.status == 'failed').toList();
      for (final item in pending) {
        item.status = 'uploading';
        item.error = null;
        notifyListeners();
        final draft = await AuthState.instance.call(
          'POST', '/v1/intel/drafts',
          body: {...item.report, 'clientKey': item.idempotencyKey},
          headers: {'Idempotency-Key': item.idempotencyKey},
        );
        if (!draft.ok || draft.data?['id'] == null) {
          item.status = (draft.status >= 400 && draft.status < 500) ? 'failed' : 'queued';
          item.error = draft.error;
          await _save();
          continue;
        }
        final draftId = draft.data['id'] as String;

        for (var i = 0; i < item.mediaPaths.length; i++) {
          final file = File(item.mediaPaths[i]);
          if (!await file.exists()) continue;
          final bytes = await file.readAsBytes();
          final name = item.mediaNames.length > i ? item.mediaNames[i] : 'media';
          final kind = RegExp(r'\.(mp4|mov|webm|m4v)$', caseSensitive: false).hasMatch(name)
              ? 'VIDEO'
              : RegExp(r'\.(mp3|m4a|aac|wav|ogg)$', caseSensitive: false).hasMatch(name)
                  ? 'AUDIO'
                  : 'IMAGE';
          final sign = await AuthState.instance.call(
            'POST', '/v1/intel/$draftId/media/sign',
            body: {'kind': kind, 'contentType': 'application/octet-stream', 'byteSize': bytes.length},
          );
          if (!sign.ok) continue;
          final put = await http
              .put(Uri.parse(sign.data?['url'] as String),
                  headers: Map<String, String>.from(sign.data?['headers'] as Map? ?? {}),
                  body: bytes)
              .timeout(const Duration(seconds: 60))
              .catchError((_) => http.Response('', 0));
          if (put.statusCode >= 400 || put.statusCode == 0) continue;
          final done = await AuthState.instance
              .call('POST', '/v1/intel/$draftId/media/${sign.data?['mediaId']}/complete');
          if (done.ok) await file.delete().catchError((_) => file);
        }

        final pub = await AuthState.instance
            .call('POST', '/v1/intel/$draftId/publish', retry: true);
        if (pub.ok && pub.data != null) {
          item.status = 'published';
          item.publicRef = pub.data['publicRef'] as String?;
          for (final p in item.mediaPaths) {
            await File(p).delete().catchError((_) => File(p));
          }
          sent++;
        } else {
          item.status = (pub.status >= 400 && pub.status < 500) ? 'failed' : 'queued';
          item.error = pub.error;
        }
        await _save();
      }
    } finally {
      _flushing = false;
    }
    return sent;
  }
}

/// Auto-flush on connectivity restore + slow sweep. Call once at startup.
void installOutboxFlush() {
  Connectivity().onConnectivityChanged.listen((results) {
    if (!results.contains(ConnectivityResult.none)) unawaited(Outbox.instance.flush());
  });
  Timer.periodic(const Duration(minutes: 1), (_) => unawaited(Outbox.instance.flush()));
  unawaited(Outbox.instance.load().then((_) => Outbox.instance.flush()));
}
