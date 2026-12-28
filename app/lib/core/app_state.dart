import 'dart:math' as math;
import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'config.dart';
import 'firebase.dart';
import 'games.dart';
import 'nakama.dart';
import 'remote.dart';
import 'theme.dart';
import 'vault.dart';
import '../sports/points.dart';
import '../sports/sports_screen.dart' show Calls;

/// App-wide state: the signed-in session, the realtime socket, the player's profile and language.
class AppState extends ChangeNotifier {
  AppState() : client = NakamaClient(host: RxConfig.host, port: RxConfig.port, ssl: RxConfig.ssl, serverKey: RxConfig.serverKey);

  NakamaClient client;
  SharedPreferences? _prefs;
  NakamaSession? session;
  NakamaSocket? _socket;
  Map<String, dynamic>? profile;
  String lang = 'ar';
  bool ready = false;

  /// White is the app's look; the player can switch to black in the account page.
  bool get night => RxColors.dark;
  Future<void> setNight(bool on) async {
    RxColors.dark = on;
    notifyListeners();
    await _prefs?.setBool('night', on);
  }

  String get userId => session?.userId ?? (profile?['userId'] ?? '') as String;

  /// The wallet's number: nine digits that never change for this account.
  /// The 9-digit wallet number the server gave this player (others send to it).
  String get walletId => (profile?['walletId'] ?? '') as String;

  /// A celebrity: buys balance in the app and gives it to players.
  bool get isCreator => profile?['creator'] == true;
  int get coins => (profile?['coins'] ?? 0) as int;
  String get username => (profile?['username'] ?? session?.username ?? '') as String;

  /// Content the control panel publishes (currency name, games, images, banners).
  Map<String, dynamic>? content;
  String get currency => ((content?['currency'] as Map?)?['code'] ?? 'UT') as String;
  /// Games switched on in the control panel (built-in list until the content arrives).
  List<GameInfo> get games {
    final list = ((content?['games'] as List?) ?? const [])
        .whereType<Map>()
        .map((g) => GameInfo(g.cast<String, dynamic>()))
        .where((g) => g.enabled && (g.isChallenge || g.inApp))
        .toList();
    return list.isEmpty ? builtinGames : list;
  }

  GameInfo? game(String id) {
    for (final g in games) {
      if (g.id == id) return g;
    }
    for (final g in builtinGames) {
      if (g.id == id) return g;
    }
    return null;
  }

  /// The player's drawn avatar id ('' = initials).
  String get avatar => (profile?['avatar'] ?? '') as String;

  /// Avatars from the content server (built-in list until it arrives).
  List<Map<String, dynamic>> get avatars {
    final list = ((content?['avatars'] as List?) ?? const []).whereType<Map>().map((a) => a.cast<String, dynamic>()).toList();
    if (list.isNotEmpty) return list;
    const ids = ['fox', 'cat', 'bear', 'panda', 'robot', 'alien', 'ninja', 'astronaut', 'owl', 'tiger', 'frog', 'penguin'];
    return [for (final id in ids) {'id': id, 'image': RemoteConfig.mediaUrl('${RemoteConfig.pagesBase}content/avatars/$id.png')}];
  }

  String avatarUrl(String id) {
    for (final a in avatars) {
      if (a['id'] == id) return (a['image'] ?? '') as String;
    }
    return '';
  }

  List<Map<String, dynamic>> get banners =>
      ((content?['banners'] as List?) ?? const []).whereType<Map>().map((b) => b.cast<String, dynamic>()).where((b) => (b['image'] ?? '') != '').toList();

  Future<void> init() async {
    _prefs = await SharedPreferences.getInstance();
    lang = _prefs!.getString('lang') ?? 'ar';
    RxColors.dark = _prefs!.getBool('night') ?? false;
    arenaAlerts = _prefs!.getBool('arena_alerts') ?? true;
    // The server address comes from the online settings (no new app needed when it moves);
    // the address built into the app is only the fallback.
    await RemoteConfig.load(_prefs!);
    final saved = _prefs!.getString('server');
    final remote = RemoteConfig.server;
    if (remote.isNotEmpty && _useServer(remote, key: RemoteConfig.serverKey)) {
      if (saved != null) await _prefs!.remove('server');
    } else if (saved != null && RxConfig.host == '10.0.2.2') {
      _useServer(saved); // development: an address typed in the app
    } else if (saved != null) {
      await _prefs!.remove('server');
    }
    // a sign-in belongs to one server: moved to another one, the player signs in there
    final was = _prefs!.getString('session_server');
    if (was != null && was != serverLabel) {
      await Vault.remove(_prefs, 'token');
      await Vault.remove(_prefs, 'refresh');
    }
    await _prefs!.setString('session_server', serverLabel);
    final token = await Vault.read(_prefs!, 'token');
    final refresh = await Vault.read(_prefs!, 'refresh');
    if (token != null && refresh != null) {
      session = NakamaSession(token, refresh);
      // the account as it was last seen, so the app opens even while the server wakes up
      profile = _kept('profile_v1');
      if (profile?['userId'] != session!.userId) profile = null;
      content = _kept('content_v1');
    }
    unawaited(RxFirebase.init());
    ready = true;
    notifyListeners();
  }

  Map<String, dynamic>? _kept(String key) {
    try {
      final v = _prefs!.getString(key);
      return v == null ? null : (jsonDecode(v) as Map).cast<String, dynamic>();
    } catch (_) {
      return null;
    }
  }

  bool get hasSavedSession => session != null;

  /// The app is open with what the phone remembers, and the server has not answered yet.
  bool connecting = false;

  /// How many times the server came back after the app had opened without it: pages that could
  /// not load then start again.
  int cameBack = 0;

  /// Keeps asking the server until it answers, while the player already looks around.
  Future<void> connectInBackground() async {
    if (connecting) return;
    connecting = true;
    notifyListeners();
    while (true) {
      try {
        session == null ? await startGuest() : await resume();
        break;
      } on NakamaException catch (e) {
        if (e.code == 16) await signOut(); // the sign-in ended: a visitor from here
      } catch (_) {}
      await Future.delayed(const Duration(seconds: 2));
    }
    connecting = false;
    cameBack++;
    notifyListeners();
  }

  /// Browsing without an account: home, games and practice work; the account and wallet
  /// pages and anything with coins ask to sign in.
  bool get isGuest => profile?['guest'] == true;

  /// Signs in as a visitor with an id kept on this phone (the same visitor every time).
  Future<void> startGuest() async {
    var id = _prefs!.getString('guest_id');
    if (id == null) {
      final r = math.Random.secure();
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
      id = 'rxg_${List.generate(32, (_) => chars[r.nextInt(chars.length)]).join()}';
      await _prefs!.setString('guest_id', id);
    }
    session = await client.authenticateDevice(id);
    await _saveSession();
    await refreshProfile();
  }

  /// New account. The server checks the password strength, the username and the robot check,
  /// then emails a 6-digit code.
  Future<void> signUp({required String email, required String username, required String password, required String captcha, String phone = ''}) async {
    session = await client.authenticateEmail(
      email: email.trim(),
      password: password,
      create: true,
      username: username.trim(),
      vars: {'captcha': captcha},
    );
    await _saveSession();
    if (phone.trim().isNotEmpty) {
      try {
        await rpc('profile_update', {'phone': phone.trim()});
      } catch (_) {}
    }
    await refreshProfile();
  }

  /// Sign in (or sign up) with a Google account. Returns false if the player closed the picker.
  Future<bool> signInWithGoogle() async {
    final token = await RxFirebase.googleIdToken();
    if (token == null) return false;
    session = await client.authenticateGoogle(token);
    await _saveSession();
    await refreshProfile();
    return true;
  }

  /// Sends this phone's notification token to the server (after any sign-in).
  Future<void> registerPush({bool ask = false}) async {
    if (session == null) return;
    try {
      final t = await RxFirebase.pushToken(ask: ask);
      if (t != null) await rpc('push_register', {'token': t});
    } catch (_) {}
  }

  /// Sign in with email or username.
  Future<void> signIn(String emailOrUsername, String password) async {
    session = await client.authenticateEmail(email: emailOrUsername.trim(), password: password);
    await _saveSession();
    await refreshProfile();
  }

  bool get emailVerified => (profile?['emailVerified'] ?? false) == true;

  /// Emails a new code. In test mode the server returns the code, which is passed back.
  Future<String?> resendCode() async {
    final res = await rpc('email_resend');
    return res['devCode'] as String?;
  }

  Future<void> verifyEmail(String code) async {
    await rpc('email_verify', {'code': code.trim()});
    await refreshProfile();
  }

  /// Forgot password, step 1. Returns the code only in test mode.
  Future<String?> requestPasswordReset(String email) async {
    try {
      await client.authenticateEmail(email: email.trim(), password: 'x', vars: {'reset': 'request'});
    } on NakamaException catch (e) {
      if (e.message.startsWith('reset_code_sent')) {
        final parts = e.message.split(':');
        return parts.length > 1 ? parts[1] : null;
      }
      rethrow;
    }
    return null;
  }

  /// Forgot password, step 2: sets the new password and signs in.
  Future<void> confirmPasswordReset(String email, String code, String newPassword) async {
    session = await client.authenticateEmail(email: email.trim(), password: newPassword, vars: {'reset': 'confirm', 'code': code.trim()});
    await _saveSession();
    await refreshProfile();
  }

  Future<void> signOut() async {
    await _socket?.close();
    _socket = null;
    session = null;
    profile = null;
    _pushSent = false;
    activeMatch = activeSearch = null;
    Points.instance.clear();
    Calls.instance.clear();
    await RxFirebase.googleSignOut();
    await Vault.remove(_prefs, 'token');
    await Vault.remove(_prefs, 'refresh');
    await _prefs?.remove('profile_v1');
    notifyListeners();
  }

  /// Signs back in with the saved session (refreshing it when needed).
  Future<void> resume() async {
    await ensureSession();
    await refreshProfile();
    if (!_pushSent) {
      _pushSent = true;
      unawaited(registerPush());
    }
  }

  bool _pushSent = false;

  /// News of every new challenge in the arena, on this phone and from the server.
  bool arenaAlerts = true;
  Future<void> setArenaAlerts(bool on) async {
    arenaAlerts = on;
    notifyListeners();
    await _prefs?.setBool('arena_alerts', on);
    try {
      await rpc('arena_alerts', {'on': on});
    } catch (_) {}
  }

  Future<void> _saveSession() async {
    await Vault.write(_prefs!, 'token', session!.token);
    await Vault.write(_prefs!, 'refresh', session!.refreshToken);
    // once per app run: tell the server where to send phone notifications
    if (!_pushSent) {
      _pushSent = true;
      unawaited(registerPush());
    }
  }

  Future<void> ensureSession() async {
    final s = session;
    if (s == null) throw NakamaException(16, 'signed out');
    if (s.expiresSoon) {
      try {
        session = await client.refresh(s);
      } on NakamaException catch (e) {
        if (e.code == 16 || e.code == 401) {
          await signOut(); // refresh token expired: the player signs in again
          throw NakamaException(16, 'signed out');
        }
        rethrow;
      }
      await _saveSession();
    }
  }

  /// Tests answer server calls with sample data (pictures of the screens without a server).
  static Future<Map<String, dynamic>> Function(String id, Map<String, dynamic>? payload)? fakeServer;

  Future<Map<String, dynamic>> rpc(String id, [Map<String, dynamic>? payload]) async {
    final fake = fakeServer;
    if (fake != null) return fake(id, payload);
    await ensureSession();
    try {
      return await client.rpc(session!, id, payload);
    } on NakamaException catch (e) {
      if (e.code == 16) await signOut();
      rethrow;
    }
  }

  Future<void> refreshProfile() async {
    profile = await rpc('profile_get');
    unawaited(_prefs?.setString('profile_v1', jsonEncode(profile)) ?? Future.value());
    notifyListeners();
    if (fakeServer == null) refreshContent();
  }

  /// Best effort: the app keeps working with its built-in defaults if this fails.
  Future<void> refreshContent() async {
    try {
      final r = await rpc('content_get');
      content = (r['content'] as Map?)?.cast<String, dynamic>();
      unawaited(_prefs?.setString('content_v1', jsonEncode(content)) ?? Future.value());
      notifyListeners();
    } catch (_) {}
  }

  Future<NakamaSocket> socket() async {
    final s = _socket;
    if (s != null && s.isOpen) return s;
    // everyone who asks at the same moment gets the same line, never two
    return _opening ??= _openSocket().whenComplete(() => _opening = null);
  }

  Future<NakamaSocket>? _opening;

  Future<NakamaSocket> _openSocket() async {
    await ensureSession();
    final s = await client.connectSocket(session!);
    _socket = s;
    s.onMatchData.listen(_matchData.add);
    s.onNotification.listen(_notes.add);
    s.onClosed.listen((_) => _down.add(null));
    return s;
  }

  final _matchData = StreamController<MatchData>.broadcast();
  final _notes = StreamController<Map<String, dynamic>>.broadcast();
  final _down = StreamController<void>.broadcast();

  /// These go on over every reconnection; a listener never has to subscribe again.
  Stream<MatchData> get matchData => _matchData.stream;
  Stream<Map<String, dynamic>> get notifications => _notes.stream;
  Stream<void> get socketDown => _down.stream;

  /// The dashboard's window: a table is only looked at, and what the server sends for it
  /// arrives through [show] instead of a line of its own.
  bool watching = false;
  void show(MatchData d) => _matchData.add(d);

  void sendMatch(String matchId, int op, Map<String, dynamic> data) => _socket?.sendMatchData(matchId, op, data);
  Future<void> leaveMatch(String matchId) async => _socket?.leaveMatch(matchId);

  /// After the phone slept: drops the line if the server no longer answers on it, so whoever
  /// needs it connects again at once instead of waiting for a timeout.
  Future<void> checkSocket() async {
    final s = _socket;
    if (s != null && s.isOpen && !await s.alive()) await s.close();
  }

  /// A game still being played, or a search still waiting, that this player left behind.
  Map<String, dynamic>? activeMatch, activeSearch;

  Future<void> refreshActive() async {
    if (isGuest || session == null) return;
    try {
      final r = await rpc('active_match');
      final m = (r['match'] as Map?)?.cast<String, dynamic>();
      final q = (r['search'] as Map?)?.cast<String, dynamic>();
      if ('$m$q' == '$activeMatch$activeSearch') return;
      activeMatch = m;
      activeSearch = q;
      notifyListeners();
    } catch (_) {}
  }

  /// Address shown in settings, e.g. https://abc.trycloudflare.com
  String get serverLabel => '${client.ssl ? 'https' : 'http'}://${client.host}${(client.ssl && client.port == 443) || (!client.ssl && client.port == 80) ? '' : ':${client.port}'}';

  bool _useServer(String address, {String key = ''}) {
    final p = RxConfig.parseServer(address);
    if (p == null) return false;
    if (!RemoteConfig.allowed(p.ssl ? 'https' : 'http', p.host)) return false; // encrypted only
    client = NakamaClient(host: p.host, port: p.port, ssl: p.ssl, serverKey: key.isNotEmpty ? key : RxConfig.serverKey);
    return true;
  }

  /// Point the app at another server (e.g. the address printed by start-rivalx.bat).
  /// Accounts live on each server, so the player signs in again there.
  Future<bool> setServer(String address) async {
    if (!_useServer(address)) return false;
    await _prefs?.setString('server', address.trim());
    await _prefs?.setString('session_server', serverLabel);
    await _socket?.close();
    _socket = null;
    session = null;
    profile = null;
    await Vault.remove(_prefs, 'token');
    await Vault.remove(_prefs, 'refresh');
    notifyListeners();
    return true;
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
