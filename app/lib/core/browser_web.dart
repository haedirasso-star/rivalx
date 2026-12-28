import 'dart:convert';
import 'dart:js_interop';
import 'dart:typed_data';

@JS('rx.google')
external JSPromise<JSString?> _google(JSString clientId);
@JS('rx.captcha')
external JSPromise<JSString?> _captcha(JSString siteKey, JSString lang);
@JS('rx.sound')
external void _sound(JSString asset, JSNumber volume);
@JS('rx.file')
external JSString _file(JSArray<JSUint8Array> parts, JSString type);
@JS('rx.push')
external JSPromise<JSString?> _push(JSString options, JSBoolean ask);
@JS('rx.pushState')
external JSString _pushState();
@JS('rx.watch')
external JSString _watch(JSFunction onData);
@JS('rx.unwatch')
external void _unwatch();
@JS('rx.ready')
external void _ready();

/// Google's own sign-in button in a small window; the ID token, or null when closed.
Future<String?> browserGoogle(String clientId) async => (await _google(clientId.toJS).toDart)?.toDart;

/// The "not a robot" check; its token, or null when closed.
Future<String?> browserCaptcha(String siteKey, String lang) async => (await _captcha(siteKey.toJS, lang.toJS).toDart)?.toDart;

/// A short sound. iPhones only let a page play what was unlocked by a touch, so all sounds go
/// through one audio line opened at the first touch.
void browserSound(String asset, double volume) => _sound(asset.toJS, volume.toJS);

/// An address for a file held in memory.
String browserFile(List<Uint8List> parts, String type) => _file([for (final p in parts) p.toJS].toJS, type.toJS).toDart;

/// Opened inside the dashboard to look at a match: the game's id ('' = the normal app). Every
/// view the dashboard hands over goes to [onData].
String browserWatch(void Function(String json) onData) => _watch(((JSString j) => onData(j.toDart)).toJS).toDart;

/// The way back was pressed at a watched table: the dashboard closes it.
void browserUnwatch() => _unwatch();

/// The app drew its first page: the start picture can go.
void browserReady() => _ready();

/// This browser's notification token; asks the player first when [ask], else only when allowed.
Future<String?> browserPush(Map<String, String?> options, bool ask) async => (await _push(jsonEncode(options).toJS, ask.toJS).toDart)?.toDart;

/// 'default' (can be asked), 'granted', 'denied', or 'none' where there are no notifications.
String browserPushState() => _pushState().toDart;
