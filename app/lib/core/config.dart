/// Server address. Change at build time without editing code:
///   flutter run --dart-define=RX_HOST=api.rivalx.app --dart-define=RX_PORT=443 --dart-define=RX_SSL=true --dart-define=RX_KEY=yourServerKey
/// Default 10.0.2.2 is the Android emulator's address for "localhost on my computer".
class RxConfig {
  static const host = String.fromEnvironment('RX_HOST', defaultValue: '10.0.2.2');
  static const port = int.fromEnvironment('RX_PORT', defaultValue: 7350);
  static const ssl = bool.fromEnvironment('RX_SSL', defaultValue: false);
  /// The number of this build, for updates (0 in development).
  static const build = int.fromEnvironment('RX_BUILD');
  static const serverKey = String.fromEnvironment('RX_KEY', defaultValue: 'defaultkey');

  /// Cloudflare Turnstile site key for the "not a robot" check. The default is Cloudflare's
  /// public test key (always passes); set the real one with --dart-define=RX_TURNSTILE=...
  static const turnstileSiteKey = String.fromEnvironment('RX_TURNSTILE', defaultValue: '1x00000000000000000000AA');

  /// Turns "https://abc.trycloudflare.com", "http://192.168.1.5:7350" or "api.rivalx.app"
  /// into host/port/ssl. Returns null when it is not a usable address.
  static ({String host, int port, bool ssl})? parseServer(String input) {
    var s = input.trim();
    if (s.isEmpty) return null;
    if (!s.contains('://')) s = 'https://$s';
    final u = Uri.tryParse(s);
    if (u == null || u.host.isEmpty || (u.scheme != 'http' && u.scheme != 'https')) return null;
    final ssl = u.scheme == 'https';
    return (host: u.host, port: u.hasPort ? u.port : (ssl ? 443 : 80), ssl: ssl);
  }

  // Realtime op codes, identical to the server's OP table.
  static const opState = 1;
  static const opRoll = 2;
  static const opMove = 3;
  static const opGameOver = 4;
  static const opError = 5;
  static const opAborted = 6;

  // Notification codes sent by the server
  static const notifyCoins = 100;
}
