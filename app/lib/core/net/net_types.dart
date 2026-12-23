/// The line is down or the server cannot be reached.
class NetDown implements Exception {
  const NetDown([this.why = '']);
  final String why;
  @override
  String toString() => 'no connection $why';
}

class NetReply {
  const NetReply(this.status, this.body);
  final int status;
  final String body;
}

/// A two-way line that carries text.
abstract class NetSocket {
  Stream<String> get messages;
  void send(String text);
  Future<void> close();
}
