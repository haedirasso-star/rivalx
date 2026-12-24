import 'package:flutter/foundation.dart' show kIsWeb;

/// In a browser every endless little movement (a drifting picture, a pulsing dot) makes the
/// phone draw the whole page again sixty times a second. There, such things stand still.
const bool calm = kIsWeb;
