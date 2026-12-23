import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// A small Nakama client built on dart:io only (REST + realtime websocket).
/// It speaks the same wire protocol as the official clients, so it can be swapped later.

class NakamaException implements Exception {
  NakamaException(this.code, this.message);
  final int code;
  final String message;
  @override
  String toString() => message;
}

class NakamaSession {
  NakamaSession(this.token, this.refreshToken) : _claims = _decode(token);

  final String token;
  final String refreshToken;
  final Map<String, dynamic> _claims;

  String get userId => _claims['uid'] as String;
  String get username => (_claims['usn'] ?? '') as String;
  DateTime get expiresAt => DateTime.fromMillisecondsSinceEpoch(((_claims['exp'] ?? 0) as num).toInt() * 1000);
  bool get expiresSoon => DateTime.now().add(const Duration(minutes: 5)).isAfter(expiresAt);

  static Map<String, dynamic> _decode(String jwt) {
    final parts = jwt.split('.');
    if (parts.length != 3) return {};
    final normalized = base64Url.normalize(parts[1]);
    return jsonDecode(utf8.decode(base64Url.decode(normalized))) as Map<String, dynamic>;
  }
}

class NakamaClient {
  NakamaClient({required this.host, required this.port, required this.ssl, required this.serverKey});

  final String host;
  final int port;
  final bool ssl;
  final String serverKey;
  final HttpClient _http = HttpClient()..connectionTimeout = const Duration(seconds: 10);

  Uri _uri(String path, [Map<String, String>? query]) =>
      Uri(scheme: ssl ? 'https' : 'http', host: host, port: port, path: path, queryParameters: query);

  String get _basic => 'Basic ${base64.encode(utf8.encode('$serverKey:'))}';

  Future<Map<String, dynamic>> _post(Uri uri, String auth, Object body) async {
    try {
      final req = await _http.postUrl(uri);
      req.headers.set(HttpHeaders.authorizationHeader, auth);
      req.headers.contentType = ContentType.json;
      req.add(utf8.encode(body is String ? body : jsonEncode(body)));
      final res = await req.close().timeout(const Duration(seconds: 20));
      final text = await res.transform(utf8.decoder).join();
      if (res.statusCode >= 500 && !text.trimLeft().startsWith('{')) throw NakamaException(14, 'network');
      final data = text.isEmpty ? <String, dynamic>{} : jsonDecode(text);
      if (res.statusCode != 200) {
        final map = data is Map<String, dynamic> ? data : <String, dynamic>{};
        throw NakamaException((map['code'] ?? res.statusCode) as int, (map['message'] ?? 'request failed').toString());
      }
      return data is Map<String, dynamic> ? data : <String, dynamic>{'value': data};
    } on SocketException {
      throw NakamaException(14, 'network');
    } on TimeoutException {
      throw NakamaException(4, 'timeout');
    }
  }

  /// Email sign-in / sign-up. `email` may also be the username when signing in.
  /// `vars` carries the robot-check token, or a password-reset request, to the server's hook.
  Future<NakamaSession> authenticateEmail({
    required String email,
    required String password,
    bool create = false,
    String? username,
    Map<String, String>? vars,
  }) async {
    final q = <String, String>{'create': '$create'};
    if (username != null && username.isNotEmpty) q['username'] = username;
    final res = await _post(_uri('/v2/account/authenticate/email', q), _basic, {
      'email': email,
      'password': password,
      'vars': vars ?? <String, String>{},
    });
    return NakamaSession(res['token'] as String, (res['refresh_token'] ?? '') as String);
  }

  /// Google account sign-in (ID token from the Google account picker). Makes the account the
  /// first time.
  Future<NakamaSession> authenticateGoogle(String idToken) async {
    final res = await _post(_uri('/v2/account/authenticate/google', {'create': 'true'}), _basic, {'token': idToken});
    return NakamaSession(res['token'] as String, (res['refresh_token'] ?? '') as String);
  }

  /// Visitor sign-in with an id kept on the phone (no account, no email).
  Future<NakamaSession> authenticateDevice(String id) async {
    final res = await _post(_uri('/v2/account/authenticate/device', {'create': 'true'}), _basic, {'id': id});
    return NakamaSession(res['token'] as String, (res['refresh_token'] ?? '') as String);
  }

  Future<NakamaSession> refresh(NakamaSession s) async {
    final res = await _post(_uri('/v2/account/session/refresh'), _basic, {'token': s.refreshToken});
    return NakamaSession(res['token'] as String, (res['refresh_token'] ?? s.refreshToken) as String);
  }

  /// Calls a server RPC. The payload is sent and returned as plain JSON (`?unwrap`).
  Future<Map<String, dynamic>> rpc(NakamaSession s, String id, [Map<String, dynamic>? payload]) {
    return _post(_uri('/v2/rpc/$id', {'unwrap': ''}), 'Bearer ${s.token}', payload ?? <String, dynamic>{});
  }

  Future<NakamaSocket> connectSocket(NakamaSession s) => NakamaSocket._connect(this, s);
}

class MatchData {
  MatchData(this.matchId, this.opCode, this.data, this.senderId);
  final String matchId;
  final int opCode;
  final Map<String, dynamic> data;
  final String? senderId;
}

class NakamaSocket {
  NakamaSocket._(this._ws) {
    _sub = _ws.listen(_onMessage, onDone: _onDone, onError: (_) => _onDone());
  }

  final WebSocket _ws;
  late final StreamSubscription _sub;
  int _cid = 0;
  final Map<String, Completer<Map<String, dynamic>>> _pending = {};
  final _matched = StreamController<Map<String, dynamic>>.broadcast();
  final _matchData = StreamController<MatchData>.broadcast();
  final _closed = StreamController<void>.broadcast();
  final _notifications = StreamController<Map<String, dynamic>>.broadcast();
  bool isOpen = true;

  Stream<Map<String, dynamic>> get onMatchmakerMatched => _matched.stream;
  Stream<MatchData> get onMatchData => _matchData.stream;
  Stream<void> get onClosed => _closed.stream;
  Stream<Map<String, dynamic>> get onNotification => _notifications.stream;

  static Future<NakamaSocket> _connect(NakamaClient c, NakamaSession s) async {
    final url = Uri(
      scheme: c.ssl ? 'wss' : 'ws',
      host: c.host,
      port: c.port,
      path: '/ws',
      queryParameters: {'lang': 'en', 'status': 'true', 'token': s.token},
    );
    final ws = await WebSocket.connect(url.toString()).timeout(const Duration(seconds: 10));
    ws.pingInterval = const Duration(seconds: 6);
    return NakamaSocket._(ws);
  }

  void _onMessage(dynamic raw) {
    final msg = jsonDecode(raw as String) as Map<String, dynamic>;
    final cid = msg['cid'] as String?;
    if (cid != null && _pending.containsKey(cid)) {
      final c = _pending.remove(cid)!;
      final err = msg['error'];
      if (err is Map) {
        c.completeError(NakamaException((err['code'] ?? 13) as int, (err['message'] ?? 'error').toString()));
      } else {
        c.complete(msg);
      }
      return;
    }
    if (msg['notifications'] is Map) {
      final list = (msg['notifications'] as Map)['notifications'];
      if (list is List) {
        for (final n in list) {
          if (n is! Map) continue;
          final raw = n['content'];
          Map<String, dynamic> content = {};
          if (raw is String && raw.isNotEmpty) {
            try {
              content = jsonDecode(raw) as Map<String, dynamic>;
            } catch (_) {}
          }
          _notifications.add({'code': int.tryParse('${n['code']}') ?? 0, 'subject': n['subject'], 'content': content});
        }
      }
      return;
    }
    if (msg['matchmaker_matched'] is Map) {
      _matched.add(Map<String, dynamic>.from(msg['matchmaker_matched'] as Map));
    } else if (msg['match_data'] is Map) {
      final d = msg['match_data'] as Map;
      final bytes = d['data'] == null ? <int>[] : base64.decode(d['data'] as String);
      final text = utf8.decode(bytes);
      final body = text.isEmpty ? <String, dynamic>{} : jsonDecode(text) as Map<String, dynamic>;
      final presence = d['presence'] as Map?;
      _matchData.add(MatchData(
        d['match_id'] as String,
        int.parse(d['op_code'].toString()),
        body,
        presence?['user_id'] as String?,
      ));
    }
  }

  void _onDone() {
    if (!isOpen) return;
    isOpen = false;
    for (final c in _pending.values) {
      c.completeError(NakamaException(14, 'disconnected'));
    }
    _pending.clear();
    _closed.add(null);
  }

  /// Does the server still answer on this line?
  Future<bool> alive() async {
    try {
      await _send({'ping': {}}).timeout(const Duration(seconds: 4));
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<Map<String, dynamic>> _send(Map<String, dynamic> body) async {
    final id = '${++_cid}';
    final c = Completer<Map<String, dynamic>>();
    if (!isOpen) throw NakamaException(14, 'disconnected');
    _pending[id] = c;
    _ws.add(jsonEncode({'cid': id, ...body}));
    return c.future.timeout(const Duration(seconds: 10), onTimeout: () {
      _pending.remove(id);
      throw NakamaException(14, 'no answer');
    });
  }

  /// Queue for a match. Players are only paired with the same game and the same stake.
  Future<String> addMatchmaker(String game, int stake) async {
    final res = await _send({
      'matchmaker_add': {
        'min_count': 2,
        'max_count': 2,
        'query': '+properties.game:$game +properties.stake:$stake',
        'string_properties': {'game': game, 'stake': '$stake'},
      }
    });
    return (res['matchmaker_ticket'] as Map)['ticket'] as String;
  }

  Future<void> removeMatchmaker(String ticket) async {
    await _send({
      'matchmaker_remove': {'ticket': ticket}
    });
  }

  Future<void> joinMatch(String matchId) async {
    await _send({
      'match_join': {'match_id': matchId}
    });
  }

  Future<void> leaveMatch(String matchId) async {
    try {
      await _send({
        'match_leave': {'match_id': matchId}
      });
    } catch (_) {}
  }

  void sendMatchData(String matchId, int opCode, Map<String, dynamic> data) {
    if (!isOpen) return;
    _ws.add(jsonEncode({
      'match_data_send': {
        'match_id': matchId,
        'op_code': '$opCode',
        'data': base64.encode(utf8.encode(jsonEncode(data))),
      }
    }));
  }

  Future<void> close() async {
    _onDone();
    await _sub.cancel();
    // a dead line never answers the goodbye: do not wait for it
    unawaited(_ws.close().catchError((_) => null));
  }
}
