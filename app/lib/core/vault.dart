import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Where the sign-in is kept: encrypted, with a key held by the phone's own secure hardware
/// (Android Keystore, iPhone Keychain). A sign-in kept by an older version moves in on the
/// first start and its readable copy is deleted. A browser has no such place; there it stays
/// in the site's own storage.
class Vault {
  static const _box = FlutterSecureStorage(aOptions: AndroidOptions(encryptedSharedPreferences: true), iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock_this_device));

  static Future<String?> read(SharedPreferences prefs, String key) async {
    final old = prefs.getString(key);
    if (kIsWeb) return old;
    try {
      if (old != null) {
        await _box.write(key: key, value: old);
        await prefs.remove(key);
        return old;
      }
      return await _box.read(key: key);
    } catch (_) {
      // the phone lost its key (a restored backup, a new screen lock): signing in again fixes it
      return old;
    }
  }

  static Future<void> write(SharedPreferences prefs, String key, String value) async {
    if (!kIsWeb) {
      try {
        await _box.write(key: key, value: value);
        await prefs.remove(key);
        return;
      } catch (_) {
        try {
          // an unreadable box is emptied once and tried again
          await _box.deleteAll();
          await _box.write(key: key, value: value);
          await prefs.remove(key);
          return;
        } catch (_) {}
        return; // no secure place on this phone: the player stays signed in until the app closes
      }
    }
    await prefs.setString(key, value);
  }

  static Future<void> remove(SharedPreferences? prefs, String key) async {
    await prefs?.remove(key);
    if (kIsWeb) return;
    try {
      await _box.delete(key: key);
    } catch (_) {}
  }
}
