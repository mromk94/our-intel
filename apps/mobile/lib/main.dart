import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';

/// API base URL. Override at build/run time:
///   flutter run --dart-define=API_URL=http://10.0.2.2:3001/api
/// (10.0.2.2 reaches the host machine from the Android emulator.)
const String kApiBaseUrl = String.fromEnvironment(
  'API_URL',
  defaultValue: 'http://localhost:3001/api',
);

void main() {
  runApp(const OurIntelApp());
}

class OurIntelApp extends StatelessWidget {
  const OurIntelApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Our Intel',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        brightness: Brightness.dark,
        scaffoldBackgroundColor: const Color(0xFF090D14),
        colorScheme: const ColorScheme.dark(
          primary: Color(0xFF39A7FF),
          secondary: Color(0xFF54D6C8),
          surface: Color(0xFF111824),
        ),
        useMaterial3: true,
      ),
      home: const FoundationStatusScreen(),
    );
  }
}

/// Foundation screen: proves the mobile app can reach the backend API.
/// Product screens arrive in Prompt 03 onward.
class FoundationStatusScreen extends StatefulWidget {
  const FoundationStatusScreen({super.key});

  @override
  State<FoundationStatusScreen> createState() => _FoundationStatusScreenState();
}

class _FoundationStatusScreenState extends State<FoundationStatusScreen> {
  late Future<Map<String, dynamic>?> _health;

  @override
  void initState() {
    super.initState();
    _health = _fetchHealth();
  }

  Future<Map<String, dynamic>?> _fetchHealth() async {
    try {
      final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
      final request = await client.getUrl(Uri.parse('$kApiBaseUrl/v1/health'));
      final response = await request.close();
      final body = await response.transform(utf8.decoder).join();
      client.close();
      if (response.statusCode != 200) return null;
      return jsonDecode(body) as Map<String, dynamic>;
    } catch (_) {
      return null;
    }
  }

  void _retry() => setState(() => _health = _fetchHealth());

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'OUR INTEL',
                style: TextStyle(
                  color: Theme.of(context).colorScheme.primary,
                  fontSize: 13,
                  letterSpacing: 2.2,
                ),
              ),
              const SizedBox(height: 8),
              const Text(
                'The world, reported by the people living in it.',
                style: TextStyle(fontSize: 24, fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 24),
              FutureBuilder<Map<String, dynamic>?>(
                future: _health,
                builder: (context, snapshot) {
                  if (snapshot.connectionState == ConnectionState.waiting) {
                    return const Center(
                      child: Padding(
                        padding: EdgeInsets.all(32),
                        child: CircularProgressIndicator(),
                      ),
                    );
                  }
                  final health = snapshot.data;
                  if (health == null) {
                    return _StatusCard(
                      color: const Color(0xFFF05B68),
                      title: 'API unreachable',
                      subtitle: 'Expected at $kApiBaseUrl\n'
                          'Start it with `npm run dev:api`, then retry.',
                      onRetry: _retry,
                    );
                  }
                  final checks = health['checks'] as Map<String, dynamic>? ?? {};
                  return _StatusCard(
                    color: health['status'] == 'ok'
                        ? const Color(0xFF36C98F)
                        : const Color(0xFFF4B84A),
                    title: 'API status: ${health['status']}',
                    subtitle: 'database: ${_checkStatus(checks, 'database')} · '
                        'redis: ${_checkStatus(checks, 'redis')}\n'
                        '${health['service']} · ${health['environment']}',
                    onRetry: _retry,
                  );
                },
              ),
            ],
          ),
        ),
      ),
    );
  }

  String _checkStatus(Map<String, dynamic> checks, String key) {
    final check = checks[key];
    return check is Map<String, dynamic> ? '${check['status']}' : 'unknown';
  }
}

class _StatusCard extends StatelessWidget {
  const _StatusCard({
    required this.color,
    required this.title,
    required this.subtitle,
    required this.onRetry,
  });

  final Color color;
  final String title;
  final String subtitle;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: const Color(0xFF111824),
        border: Border.all(color: const Color(0xFF263447)),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.circle, size: 10, color: color),
              const SizedBox(width: 8),
              Text(title, style: TextStyle(color: color, fontWeight: FontWeight.w600)),
            ],
          ),
          const SizedBox(height: 10),
          Text(
            subtitle,
            style: const TextStyle(color: Color(0xFF98A6B8), fontSize: 13, height: 1.5),
          ),
          const SizedBox(height: 12),
          TextButton(onPressed: onRetry, child: const Text('Retry')),
        ],
      ),
    );
  }
}
