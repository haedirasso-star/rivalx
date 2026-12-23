/// Keeps the channel's video: a file on phones, memory in the browser.
library;

export 'clip_store_io.dart' if (dart.library.js_interop) 'clip_store_web.dart';
