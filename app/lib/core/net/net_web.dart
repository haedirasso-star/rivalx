import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:web_socket_channel/web_socket_channel.dart';

import 'net_types.dart';

final _http = http.Client();

Future<NetReply> netSend(String method, Uri uri, {Map<String, String> headers = const {}, String? body, Duration wait = const Duration(seconds: 20)}) async {
  try {
    final req = http.Request(method, uri)..headers.addAll(headers);
    if (body != null) req.bodyBytes = utf8.encode(body);
    final res = await http.Response.fromStream(await _http.send(req).timeout(wait)).timeout(wait);
    return NetReply(res.statusCode, utf8.decode(res.bodyBytes));
  } on http.ClientException catch (e) {
    throw NetDown(e.message);
  }
}

class _WebSocket implements NetSocket {
  _WebSocket(this._ws);
  final WebSocketChannel _ws;
  @override
  late final Stream<String> messages = _ws.stream.where((m) => m is String).cast<String>();
  @override
  void send(String text) => _ws.sink.add(text);
  @override
  Future<void> close() async => _ws.sink.close();
}

/// The browser answers the server's pings itself.
Future<NetSocket> netSocket(Uri uri) async {
  final ws = WebSocketChannel.connect(uri);
  try {
    await ws.ready.timeout(const Duration(seconds: 10));
  } on TimeoutException {
    rethrow;
  } catch (e) {
    throw NetDown('$e');
  }
  return _WebSocket(ws);
}
