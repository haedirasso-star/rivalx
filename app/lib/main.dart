import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

import 'core/app_state.dart';
import 'core/watch.dart';
import 'core/browser.dart';
import 'core/firebase.dart';
import 'core/i18n.dart';
import 'core/theme.dart';
import 'screens/splash_screen.dart';
import 'sports/sports_data.dart';
import 'sports/sports_screen.dart';

/// Lets goal alerts show a banner on whatever page is open.
final rxMessenger = GlobalKey<ScaffoldMessengerState>();

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
  final state = AppState();
  if (kIsWeb) {
    final table = watchTable(state);
    if (table != null) {
      runApp(AppScope(state: state, child: RivalXApp(home: table)));
      WidgetsBinding.instance.addPostFrameCallback((_) => browserReady());
      return;
    }
  }
  SportsData.relay = (path) async => (await state.rpc('feed_get', {'path': path}))['d'];
  GoalAlerts.init(rxMessenger);
  // a phone notification that arrives while the app is open shows as a banner
  RxFirebase.foreground.stream.listen((m) {
    // these come over the open line as well, and are shown from there
    if (const {'arena', 'slip', 'prize'}.contains(m.data['kind'])) return;
    final n = m.notification;
    if (n == null) return;
    rxMessenger.currentState?.showSnackBar(SnackBar(
      behavior: SnackBarBehavior.floating,
      duration: const Duration(seconds: 5),
      content: Text('${n.title ?? ''}\n${n.body ?? ''}'.trim()),
    ));
  });
  runApp(AppScope(state: state, child: const RivalXApp()));
  if (kIsWeb) WidgetsBinding.instance.addPostFrameCallback((_) => browserReady());
}

class RivalXApp extends StatefulWidget {
  const RivalXApp({super.key, this.home = const SplashScreen()});
  final Widget home;
  @override
  State<RivalXApp> createState() => _RivalXAppState();
}

class _RivalXAppState extends State<RivalXApp> {
  bool? _was;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    if (_was != app.night) {
      _was = app.night;
      // pages already open take the new colours too
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        void redraw(Element e) {
          e.markNeedsBuild();
          e.visitChildren(redraw);
        }

        (context as Element).visitChildren(redraw);
      });
    }
    final bars = app.night ? Brightness.light : Brightness.dark;
    SystemChrome.setSystemUIOverlayStyle(SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: bars,
      systemNavigationBarColor: RxColors.ink,
      systemNavigationBarIconBrightness: bars,
    ));
    return MaterialApp(
      title: 'RivalX',
      debugShowCheckedModeBanner: false,
      scaffoldMessengerKey: rxMessenger,
      theme: buildTheme(),
      locale: Locale(app.lang),
      supportedLocales: const [Locale('ar'), Locale('en')],
      localizationsDelegates: const [
        StringsDelegate(),
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      home: widget.home,
    );
  }
}
