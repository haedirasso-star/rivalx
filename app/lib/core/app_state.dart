import 'dart:async';
import 'dart:math';

import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'config.dart';
import 'nakama.dart';

/// App-wide state: the signed-in session, the realtime socket, the player's profile and language.
class AppState extends ChangeNotifier {
  AppState()
      : client = NakamaClient(host: RxConfig.host, port: RxConfig.port, ssl: RxConfig.ssl, serverKey: RxConfig.serverKey);

  final NakamaClient client;
  SharedPreferences? _prefs;
  NakamaSession? session;
  NakamaSocket? _socket;
  Map<String, dynamic>? profile;
  String lang = 'ar';
  bool ready = false;

  String get userId => session?.userId ?? '';
  int get coins => (profile?['coins'] ?? 0) as int;
  String get username => (profile?['username'] ?? session?.username ?? '') as String;
  bool get isReferee => (profile?['isReferee'] ?? false) == true;

  Future<void> init() async {
    _prefs = await SharedPreferences.getInstance();
    lang = _prefs!.getString('lang') ?? 'ar';
    final token = _prefs!.getString('token');
    final refresh = _prefs!.getString('refresh');
    if (token != null && refresh != null) {
      session = NakamaSession(token, refresh);
    }
    ready = true;
    notifyListeners();
  }

  bool get hasSavedSession => session != null;

  String _deviceId() {
    var id = _prefs!.getString('device_id');
    if (id == null) {
      final r = Random.secure();
      id = 'rx-${List.generate(24, (_) => r.nextInt(16).toRadixString(16)).join()}';
      _prefs!.setString('device_id', id);
    }
    return id;
  }

  Future<void> signIn(String username) async {
    session = await client.authenticateDevice(_deviceId(), username: username);
    await _saveSession();
    await refreshProfile();
  }

  /// Signs back in with the saved session (refreshing it when needed).
  Future<void> resume() async {
    await ensureSession();
    await refreshProfile();
  }

  Future<void> _saveSession() async {
    await _prefs!.setString('token', session!.token);
    await _prefs!.setString('refresh', session!.refreshToken);
  }

  Future<void> ensureSession() async {
    final s = session;
    if (s == null) throw NakamaException(16, 'signed out');
    if (s.expiresSoon) {
      try {
        session = await client.refresh(s);
      } on NakamaException catch (e) {
        if (e.code == 16 || e.code == 401) {
          // Refresh token expired too: sign in again silently with this device.
          session = await client.authenticateDevice(_deviceId());
        } else {
          rethrow;
        }
      }
      await _saveSession();
    }
  }

  Future<Map<String, dynamic>> rpc(String id, [Map<String, dynamic>? payload]) async {
    await ensureSession();
    try {
      return await client.rpc(session!, id, payload);
    } on NakamaException catch (e) {
      if (e.code != 16) rethrow;
      session = await client.authenticateDevice(_deviceId());
      await _saveSession();
      return client.rpc(session!, id, payload);
    }
  }

  Future<void> refreshProfile() async {
    profile = await rpc('profile_get');
    notifyListeners();
  }

  Future<NakamaSocket> socket() async {
    await ensureSession();
    final s = _socket;
    if (s != null && s.isOpen) return s;
    _socket = await client.connectSocket(session!);
    return _socket!;
  }

  Future<void> setLang(String code) async {
    lang = code;
    await _prefs?.setString('lang', code);
    notifyListeners();
  }
}

class AppScope extends InheritedNotifier<AppState> {
  const AppScope({super.key, required AppState state, required super.child}) : super(notifier: state);

  static AppState of(BuildContext context) => context.dependOnInheritedWidgetOfExactType<AppScope>()!.notifier!;
  static AppState read(BuildContext context) => context.getInheritedWidgetOfExactType<AppScope>()!.notifier!;
}
