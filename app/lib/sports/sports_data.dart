import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart' show kIsWeb;

import 'package:shared_preferences/shared_preferences.dart';

import '../core/net/net.dart';

/// Football data from the same feed the TOTV app uses (cdn.totv.app): today's and the coming
/// days' matches, each match's events, line-ups and statistics, and league tables.
/// Comments and watching are not part of RivalX.
class SportsData {
  SportsData._();

  static const cdn = 'https://cdn.totv.app';

  /// The feed's own backup: the match list only.
  static const backup = 'https://haedirasso-star.github.io/totv-sports';

  /// The badges kept beside the web app, for when the feed is closed.
  static const badges = 'https://haedirasso-star.github.io/rivalx/app/feed';
  static const liveStates = {'1H', '2H', 'HT', 'ET', 'BT', 'P', 'LIVE', 'INT'};
  static const doneStates = {'FT', 'AET', 'PEN'};

  static Map<String, dynamic>? _cache;
  static DateTime _at = DateTime(2000);

  /// The feed read through the game server (set by the app). The only way in a browser; on a
  /// phone it is used when the feed itself does not answer.
  static Future<dynamic> Function(String path)? relay;

  /// The feed did not answer: until then go straight to the other ways.
  static DateTime _closedUntil = DateTime(2000);
  static bool get _closed => DateTime.now().isBefore(_closedUntil);

  static String url(String? p) {
    if (p == null || p.isEmpty) return '';
    if (p.startsWith('http')) return p;
    final path = p.replaceFirst(RegExp(r'^/+'), '');
    // the web app keeps the badges beside itself (tool/feed_logos.mjs)
    return kIsWeb ? '${Uri.base.resolve('feed/$path')}' : '${_closed ? badges : cdn}/$path';
  }

  static Future<dynamic> _json(String path, {int bustMin = 1}) async {
    final through = relay;
    if (kIsWeb && through != null) {
      if (path != 'matches.json') return through(path);
      // the list never waits for a sleeping server: its backup is open to browsers
      try {
        return await through(path).timeout(const Duration(seconds: 5));
      } catch (_) {
        return _read(backup, path, bustMin);
      }
    }
    if (!_closed) {
      try {
        return await _read(cdn, path, bustMin);
      } on _Missing {
        rethrow; // the feed is fine, it just has no such page
      } catch (_) {
        _closedUntil = DateTime.now().add(const Duration(minutes: 5));
      }
    }
    if (path == 'matches.json') {
      try {
        return await _read(backup, path, bustMin);
      } catch (_) {}
    }
    if (through == null) throw NetDown('feed closed');
    return through(path);
  }

  static Future<dynamic> _read(String base, String path, int bustMin) async {
    final b = DateTime.now().millisecondsSinceEpoch ~/ (bustMin * 60000);
    final res = await netSend('GET', Uri.parse('$base/$path?b=$b'), wait: const Duration(seconds: 10));
    if (res.status == 404) throw const _Missing();
    if (res.status != 200) throw NetDown('HTTP ${res.status}');
    return jsonDecode(res.body);
  }

  /// All matches (a few days around today) and the leagues. Kept for a minute.
  /// Sample matches for the pictures in the tests.
  static void seed(Map<String, dynamic> d) {
    _cache = d;
    _at = DateTime.now();
  }

  static Future<Map<String, dynamic>> matches({bool force = false}) async {
    if (!force && _cache != null && DateTime.now().difference(_at).inSeconds < 60) return _cache!;
    try {
      final d = await _json('matches.json');
      _cache = (d as Map).cast<String, dynamic>();
      _at = DateTime.now();
      unawaited(_keep(jsonEncode(d)));
    } catch (e) {
      _cache ??= await _kept();
      if (_cache == null) rethrow;
    }
    return _cache!;
  }

  // the last list stays on the phone, for when nothing answers
  static Future<void> _keep(String list) async {
    try {
      await (await SharedPreferences.getInstance()).setString('feed_v1', list);
    } catch (_) {}
  }

  static Future<Map<String, dynamic>?> _kept() async {
    try {
      final v = (await SharedPreferences.getInstance()).getString('feed_v1');
      return v == null ? null : (jsonDecode(v) as Map).cast<String, dynamic>();
    } catch (_) {
      return null;
    }
  }

  /// Live scores, minute and goals for the matches being played (refreshed every few seconds
  /// on the CDN while games are on).
  static Future<List<Map<String, dynamic>>> live() async {
    try {
      final j = await _json('live/live.json', bustMin: 1);
      return (((j as Map)['games'] as List?) ?? const []).whereType<Map>().map((m) => m.cast<String, dynamic>()).toList();
    } catch (_) {
      return const [];
    }
  }

  static String _norm(String x) => x.toLowerCase().replaceAll(RegExp(r'[^a-z]'), '');

  /// The live record of a scheduled match: same kick-off (within 3 hours) and the same home team.
  static Map<String, dynamic>? liveOf(Match m, List<Map<String, dynamic>> games) {
    final hn = _norm('${m.home['n'] ?? ''}');
    for (final g in games) {
      final ts = (g['ts'] as num?)?.toInt() ?? 0;
      if ((ts - m.ts).abs() > 3 * 3600) continue;
      final gh = _norm('${(g['h'] as Map?)?['n'] ?? ''}');
      if (hn.isNotEmpty && gh.isNotEmpty && (gh.contains(hn) || hn.contains(gh))) return g;
    }
    return null;
  }

  static Future<Map<String, dynamic>?> details(dynamic id) async {
    try {
      return ((await _json('m/$id.json')) as Map).cast<String, dynamic>();
    } catch (_) {
      return null;
    }
  }

  static Future<Map<String, dynamic>?> standings(dynamic lg) async {
    try {
      return ((await _json('standings/$lg.json', bustMin: 30)) as Map).cast<String, dynamic>();
    } catch (_) {
      return null;
    }
  }
}

class _Missing implements Exception {
  const _Missing();
}

/// One match row from matches.json.
class Match {
  Match(this.raw);
  final Map<String, dynamic> raw;

  dynamic get id => raw['id'];
  dynamic get league => raw['lg'];
  int get ts => (raw['ts'] as num?)?.toInt() ?? 0;
  DateTime get time => DateTime.fromMillisecondsSinceEpoch(ts * 1000);
  String get state => '${raw['st'] ?? ''}';
  bool get live => SportsData.liveStates.contains(state);
  bool get done => SportsData.doneStates.contains(state);
  Map<String, dynamic> get home => ((raw['h'] ?? const {}) as Map).cast<String, dynamic>();
  Map<String, dynamic> get away => ((raw['a'] ?? const {}) as Map).cast<String, dynamic>();
  int? get gh => (raw['gh'] as num?)?.toInt();
  int? get ga => (raw['ga'] as num?)?.toInt();
  String get minute => '${raw['min'] ?? raw['el'] ?? ''}';
  String get venue => '${raw['venue'] ?? ''}';

  static String team(Map<String, dynamic> t) => '${t['ar'] ?? t['n'] ?? ''}';

  /// The live overlay (from live.json), when the match is on.
  Map<String, dynamic>? liveRec;
  bool get isLive => liveRec != null ? liveRec!['st'] == 'in' : live;
  bool get isDone => liveRec != null ? liveRec!['st'] == 'post' : done;
  int? get scoreH => liveRec != null && liveRec!['st'] != 'pre' ? ((liveRec!['h'] as Map?)?['s'] as num?)?.toInt() : gh;
  int? get scoreA => liveRec != null && liveRec!['st'] != 'pre' ? ((liveRec!['a'] as Map?)?['s'] as num?)?.toInt() : ga;
  String get clock => liveRec != null ? '${liveRec!['clk'] ?? ''}' : '';
  bool get halftime => '${liveRec?['sn'] ?? ''}'.contains('HALFTIME') || state == 'HT';
}
