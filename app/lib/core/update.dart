/// Installing a new version from inside the app: Android only.
library;

export 'update_io.dart' if (dart.library.js_interop) 'update_none.dart';
