/// Server address. Change at build time without editing code:
///   flutter run --dart-define=RX_HOST=api.rivalx.app --dart-define=RX_PORT=443 --dart-define=RX_SSL=true --dart-define=RX_KEY=yourServerKey
/// Default 10.0.2.2 is the Android emulator's address for "localhost on my computer".
class RxConfig {
  static const host = String.fromEnvironment('RX_HOST', defaultValue: '10.0.2.2');
  static const port = int.fromEnvironment('RX_PORT', defaultValue: 7350);
  static const ssl = bool.fromEnvironment('RX_SSL', defaultValue: false);
  static const serverKey = String.fromEnvironment('RX_KEY', defaultValue: 'defaultkey');

  // Realtime op codes, identical to the server's OP table.
  static const opState = 1;
  static const opRoll = 2;
  static const opMove = 3;
  static const opGameOver = 4;
  static const opError = 5;
  static const opAborted = 6;
}
