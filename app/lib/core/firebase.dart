import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:google_sign_in/google_sign_in.dart';

import 'browser.dart';

/// Firebase project "RivalX" (rivalx-32c00). These values are public identifiers that ship in
/// every Android app; the secret service-account key lives only on the server.
class RxFirebase {
  static const _options = FirebaseOptions(
    apiKey: 'AIzaSyAbH-MaC12j9U_UgGdCm17Ccv1jJxDFewU',
    appId: '1:1023902786660:android:926fbd844e18f34695eb71',
    messagingSenderId: '1023902786660',
    projectId: 'rivalx-32c00',
    storageBucket: 'rivalx-32c00.firebasestorage.app',
  );

  /// Our server checks Google ID tokens issued for this (web) client.
  static const googleServerClientId = '1023902786660-h31ik30ag60n168qchkfmnamsqeiapdb.apps.googleusercontent.com';

  static bool _ready = false;
  static bool _googleReady = false;

  /// Messages that arrive while the app is open (shown as a banner by the app).
  static final foreground = StreamController<RemoteMessage>.broadcast();

  static bool get supported => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  static Future<bool> init() async {
    if (_ready) return true;
    if (!supported) return false;
    try {
      await Firebase.initializeApp(options: _options);
      FirebaseMessaging.onMessage.listen(foreground.add);
      FirebaseMessaging.onMessageOpenedApp.listen(opened.add);
      unawaited(FirebaseMessaging.instance.getInitialMessage().then((m) {
        if (m != null) opened.add(m);
      }));
      _ready = true;
    } catch (e) {
      debugPrint('firebase init: $e');
    }
    return _ready;
  }

  /// A browser that can show notifications but was not asked yet.
  static bool get canAsk => kIsWeb && browserPushState() == 'default';

  /// The notification that opened the app, or was touched while it was away.
  static final opened = StreamController<RemoteMessage>.broadcast();

  /// Asks to show notifications (Android 13+) and returns this phone's token.
  static Future<String?> pushToken({bool ask = false}) async {
    if (kIsWeb) return browserPush(_options.asMap, ask);
    if (!await init()) return null;
    try {
      await FirebaseMessaging.instance.requestPermission();
      return await FirebaseMessaging.instance.getToken();
    } catch (e) {
      debugPrint('push token: $e');
      return null;
    }
  }

  /// Google account picker; returns the ID token for our server, or null if cancelled.
  static Future<String?> googleIdToken() async {
    if (kIsWeb) return browserGoogle(googleServerClientId);
    if (!supported) throw UnsupportedError('google');
    final g = GoogleSignIn.instance;
    if (!_googleReady) {
      await g.initialize(serverClientId: googleServerClientId);
      _googleReady = true;
    }
    try {
      final account = await g.authenticate();
      return account.authentication.idToken;
    } on GoogleSignInException catch (e) {
      if (e.code == GoogleSignInExceptionCode.canceled) return null;
      rethrow;
    }
  }

  static Future<void> googleSignOut() async {
    if (!_googleReady) return;
    try {
      await GoogleSignIn.instance.signOut();
    } catch (_) {}
  }
}
