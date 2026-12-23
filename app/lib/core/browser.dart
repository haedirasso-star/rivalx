/// What only the browser can do (functions of web_shell/shell.js); on phones these do nothing.
library;

export 'browser_none.dart' if (dart.library.js_interop) 'browser_web.dart';
