import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

/// API base — the dev server binds :3001 with the `api` global prefix.
const String kApiBase = String.fromEnvironment(
  'API_BASE',
  defaultValue: 'http://10.0.2.2:3001/api', // Android emulator → host loopback
);

class ApiResult {
  final bool ok;
  final int status;
  /// Response envelope `data` — may be a Map or a List depending on endpoint.
  final dynamic data;
  final String? error;
  const ApiResult(this.ok, this.status, this.data, this.error);
}

/// Session/auth state — opaque bearer token persisted in SharedPreferences.
class AuthState extends ChangeNotifier {
  static const _key = 'oi_token';
  String? _token;
  Map<String, dynamic>? _me;

  String? get token => _token;
  Map<String, dynamic>? get me => _me;
  bool get signedIn => _token != null;

  static final AuthState instance = AuthState._();
  AuthState._();

  Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    _token = prefs.getString(_key);
    if (_token != null) await refreshMe();
    notifyListeners();
  }

  Future<ApiResult> call(String method, String path,
      {Map<String, dynamic>? body, bool auth = true}) async {
    try {
      final uri = Uri.parse('$kApiBase$path');
      final headers = <String, String>{
        'Content-Type': 'application/json',
        if (auth && _token != null) 'Authorization': 'Bearer $_token',
      };
      final req = http.Request(method, uri)..headers.addAll(headers);
      if (body != null) req.body = jsonEncode(body);
      final res = await http.Response.fromStream(await req.send());
      final json = jsonDecode(res.body) as Map<String, dynamic>?;
      if (res.statusCode >= 400) {
        final err = (json?['error'] as Map?)?['message'] ?? 'HTTP ${res.statusCode}';
        return ApiResult(false, res.statusCode, null, err.toString());
      }
      return ApiResult(true, res.statusCode, json?['data'], null);
    } catch (e) {
      return ApiResult(false, 0, null, 'Network error: $e');
    }
  }

  Future<ApiResult> login(String identity, String password) async {
    final res = await call('POST', '/v1/auth/login',
        body: {'identity': identity, 'password': password}, auth: false);
    final token = res.data?['token'] as String?;
    if (res.ok && token != null) {
      await _saveToken(token);
      await refreshMe();
    }
    return res;
  }

  Future<ApiResult> register(String email, String handle, String password) async {
    final res = await call('POST', '/v1/auth/register',
        body: {
          'email': email,
          'handle': handle.replaceFirst('@', ''),
          'password': password,
        },
        auth: false);
    final token = res.data?['token'] as String?;
    if (res.ok && token != null) {
      await _saveToken(token);
      await refreshMe();
    }
    return res;
  }

  Future<void> refreshMe() async {
    final res = await call('GET', '/v1/users/me');
    if (res.ok) _me = res.data;
    notifyListeners();
  }

  Future<void> logout() async {
    await call('POST', '/v1/auth/logout');
    _token = null;
    _me = null;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_key);
    notifyListeners();
  }

  Future<void> _saveToken(String token) async {
    _token = token;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_key, token);
    notifyListeners();
  }
}
