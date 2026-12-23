import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'net_types.dart';

final _http = HttpClient()..connectionTimeout = const Duration(seconds: 10);

/// One request. Throws [NetDown] without a connection and TimeoutException when it is too slow.
Future<NetReply> netSend(String method, Uri uri, {Map<String, String> headers = const {}, String? body, Duration wait = const Duration(seconds: 20)}) async {
  try {
    final req = await _http.openUrl(method, uri).timeout(wait);
    headers.forEach(req.headers.set);
    if (body != null) req.add(utf8.encode(body));
    final res = await req.close().timeout(wait);
    return NetReply(res.statusCode, await res.transform(utf8.decoder).join().timeout(wait));
  } on SocketException catch (e) {
    throw NetDown(e.message);
  }
}

class _IoSocket implements NetSocket {
  _IoSocket(this._ws);
  final WebSocket _ws;
  @override
  late final Stream<String> messages = _ws.where((m) => m is String).cast<String>();
  @override
  void send(String text) => _ws.add(text);
  @override
  Future<void> close() => _ws.close();
}

Future<NetSocket> netSocket(Uri uri) async {
  final ws = await WebSocket.connect(uri.toString()).timeout(const Duration(seconds: 10));
  ws.pingInterval = const Duration(seconds: 6);
  return _IoSocket(ws);
}
