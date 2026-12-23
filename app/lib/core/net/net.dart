/// Connections in one shape for both homes of the app: the phone app (dart:io) and the web
/// app for iPhone (the browser).
library;

export 'net_io.dart' if (dart.library.js_interop) 'net_web.dart';
export 'net_types.dart';
