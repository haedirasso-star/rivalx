import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

import 'core/app_state.dart';
import 'core/i18n.dart';
import 'core/theme.dart';
import 'screens/splash_screen.dart';
import 'sports/sports_screen.dart';

/// Lets goal alerts show a banner on whatever page is open.
final rxMessenger = GlobalKey<ScaffoldMessengerState>();

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(
    statusBarColor: Colors.transparent,
    statusBarIconBrightness: Brightness.light,
    systemNavigationBarColor: RxColors.ink,
  ));
  final state = AppState();
  GoalAlerts.init(rxMessenger);
  runApp(AppScope(state: state, child: const RivalXApp()));
}

class RivalXApp extends StatelessWidget {
  const RivalXApp({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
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
      home: const SplashScreen(),
    );
  }
}
