import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Settings the app reads from the internet at start, so the server address, the media
/// address and the TOTV Live channel can change without building a new app.
///
/// Sources, tried in order (the first that answers wins); the last good copy is kept on the
/// phone, so the app still starts when none answers:
///   1. the `config` branch of the repository (changed by the deploy and test-server workflows)
///   2. the website (GitHub Pages)
///
/// {
///   "server": "https://api.example.com",   game server (HTTPS only in release builds)
///   "key": "rvx_…",                        Nakama server key
///   "media": "https://cdn.example.com/rivalx/",  where game pictures and avatars live
///   "live": { "show": true, "name": "TOTV Live", "url": "https://…/live.m3u8",
///             "state": "https://…/rest/v1/live_channel?select=visible,on_air,title,poster&limit=1",
///             "apikey": "…" }
/// }
class RemoteConfig {
  RemoteConfig._();

  static const sources = [
    'https://raw.githubusercontent.com/haedirasso-star/rivalx/config/app.json',
    'https://haedirasso-star.github.io/rivalx/app.json',
  ];

  /// Where the built-in pictures were published first; rewritten to [media] when set.
  static const pagesBase = 'https://haedirasso-star.github.io/rivalx/';

  static Map<String, dynamic> data = const {};
  static const _kCache = 'remote_config_v1';

  static String get server => '${data['server'] ?? ''}'.trim();
  static String get serverKey => '${data['key'] ?? ''}'.trim();
  static String get media {
    final m = '${data['media'] ?? ''}'.trim();
    if (!m.startsWith('https://')) return '';
    return m.endsWith('/') ? m : '$m/';
  }

  static Map<String, dynamic> get live => (data['live'] is Map) ? (data['live'] as Map).cast<String, dynamic>() : const {};

  /// A picture or video address, moved to the media server when one is set.
  static String mediaUrl(String url) {
    final m = media;
    if (m.isEmpty || !url.startsWith(pagesBase)) return url;
    return m + url.substring(pagesBase.length);
  }

  /// Loads the saved copy, then asks the sources (at most [wait]). Never throws.
  static Future<void> load(SharedPreferences prefs, {Duration wait = const Duration(seconds: 4)}) async {
    try {
      final saved = prefs.getString(_kCache);
      if (saved != null) data = (jsonDecode(saved) as Map).cast<String, dynamic>();
    } catch (_) {}
    try {
      final fresh = await _fetch().timeout(wait);
      if (fresh != null) {
        data = fresh;
        await prefs.setString(_kCache, jsonEncode(fresh));
      }
    } catch (_) {}
  }

  static Future<Map<String, dynamic>?> _fetch() async {
    final http = HttpClient()..connectionTimeout = const Duration(seconds: 3);
    try {
      for (final src in sources) {
        try {
          final req = await http.getUrl(Uri.parse('$src?t=${DateTime.now().millisecondsSinceEpoch ~/ 60000}'));
          final res = await req.close().timeout(const Duration(seconds: 4));
          if (res.statusCode != 200) {
            await res.drain<void>();
            continue;
          }
          final text = await res.transform(utf8.decoder).join();
          final v = jsonDecode(text);
          if (v is Map && v.isNotEmpty) return v.cast<String, dynamic>();
        } catch (_) {}
      }
      return null;
    } finally {
      http.close(force: true);
    }
  }

  /// The connection to the game server must be encrypted. Plain http is allowed only in debug
  /// builds or for the emulator and a computer on the same network (development).
  static bool allowed(String scheme, String host) {
    if (scheme == 'https') return true;
    if (kDebugMode) return true;
    return host == '10.0.2.2' || host == 'localhost' || host == '127.0.0.1' || RegExp(r'^192\.168\.').hasMatch(host);
  }
}
