// Renders the game screens at real phone sizes, with the app's real fonts, and saves pictures
// (run with --update-goldens). Any error thrown while building or animating fails the test.
// The pictures go to the "screens" branch so the design can be checked without a phone.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show OffsetLayer;
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rivalx/cards/controller.dart';
import 'package:rivalx/cards/engine.dart' show CardView;
import 'package:rivalx/cards/hand.dart';
import 'package:rivalx/cards/table_screen.dart';
import 'package:rivalx/core/app_state.dart';
import 'package:rivalx/core/i18n.dart';
import 'package:rivalx/core/theme.dart';
import 'package:rivalx/discs/discs_screen.dart';
import 'package:rivalx/discs/table_view.dart';
import 'package:rivalx/domino/controller.dart';
import 'package:rivalx/domino/table_screen.dart';
import 'package:rivalx/domino/tile.dart' show DominoArt;
import 'package:rivalx/widgets/app_update.dart';
import 'package:rivalx/widgets/arena_news.dart';
import 'package:rivalx/widgets/live_video.dart';
import 'package:rivalx/widgets/common.dart' show RxButton;
import 'package:rivalx/widgets/match_end.dart';
import 'package:rivalx/widgets/rematch.dart';
import 'package:rivalx/domino/sfx.dart';
import 'package:rivalx/main.dart' show RivalXApp;
import 'package:rivalx/widgets/game_audio.dart';
import 'package:rivalx/widgets/table_kit.dart';
import 'package:rivalx/core/match_link.dart';
import 'package:rivalx/screens/arena_screen.dart';
import 'package:rivalx/screens/bets_screen.dart';
import 'package:rivalx/screens/game_screen.dart';
import 'package:rivalx/screens/home_screen.dart';
import 'package:rivalx/screens/news_screen.dart';
import 'package:rivalx/screens/search_screen.dart';
import 'package:rivalx/screens/shell.dart';
import 'package:rivalx/sports/live_odds.dart';
import 'package:rivalx/sports/sports_data.dart';
import 'package:rivalx/sports/sports_screen.dart';
import 'package:rivalx/screens/profile_screen.dart';
import 'package:rivalx/screens/wallet_screen.dart';
import 'package:rivalx/screens/withdraw_screen.dart';
import 'package:rivalx/screens/transfer_screen.dart';
import 'package:rivalx/screens/buy_screen.dart';
import 'package:rivalx/screens/verify_screen.dart';
import 'package:rivalx/widgets/guest_gate.dart';
import 'package:rivalx/widgets/nav_bar.dart' show NavTo;
import 'package:rivalx/tawla/board.dart' show TawlaArt;
import 'package:rivalx/tawla/controller.dart';
import 'package:rivalx/tawla/table_screen.dart';

Future<void> _font(String family, String path) async {
  final f = File(path);
  if (!f.existsSync()) return;
  final loader = FontLoader(family)..addFont(Future.value(ByteData.view(f.readAsBytesSync().buffer)));
  await loader.load();
}

Future<void> loadFonts() async {
  await _font('Anton', 'assets/fonts/Anton-Regular.ttf');
  await _font('Noto Sans Arabic', 'assets/fonts/NotoSansArabic.ttf');
  await _font('Roboto', 'assets/fonts/NotoSansArabic.ttf');
  await _font('MaterialIcons', 'test/fonts/MaterialIcons.otf');
}

// sample answers in place of the server
final _couponSlip = {
  'id': 'c1', 'type': 'combo', 'h': 'قسيمة', 'a': '3 مباريات', 'market': 'combo', 'pick': '', 'points': 500, 'price': 12.541, 'pays': 6270, 'status': 'open', 'ts': 1798288200, 'at': 1798270000000,
  'legs': [
    {'match': 'x1', 'ts': 1798288200, 'h': 'أستون فيلا', 'a': 'ليدز يونايتد', 'market': '1x2', 'pick': 'Away', 'price': 3.47, 'st': 'won', 'score': '1 - 2'},
    {'match': 'x2', 'ts': 1798297200, 'h': 'توتنهام', 'a': 'بورنموث', 'market': 'total', 'pick': 'Over 2.5', 'price': 2.1, 'st': 'back'},
    {'match': 'x3', 'ts': 1798297200, 'h': 'إيبسويتش', 'a': 'برينتفورد', 'market': '1x2', 'pick': 'Away', 'price': 1.72},
  ],
};
final _now = DateTime.now().millisecondsSinceEpoch;
final _profile = {'userId': '7f3c9a10-2b44-4d1e-9a51-0c6e1f2a7b88', 'username': 'Haedir', 'coins': 2480, 'avatar': '', 'email': 'h@rivalx.app', 'emailVerified': true, 'phone': '+9647700000000', 'walletId': '482913675', 'trust': 92, 'ratings': {'tawla': {'games': 18, 'wins': 12}, 'domino': {'games': 9, 'wins': 5}}};
var _fakeCreator = false;
bool realOdds = false;

/// How long one picture of the table takes on this machine (drawn by the processor, so the
/// number only means something next to another run): the average of 40 frames.
Future<void> smooth(WidgetTester t, String name) async {
  await t.pump(const Duration(milliseconds: 16));
  final w = Stopwatch();
  for (var i = 0; i < 44; i++) {
    if (i == 4) w.start(); // the first frames may prepare things
    await t.pump(const Duration(milliseconds: 16));
    // ignore: invalid_use_of_protected_member
    final layer = t.binding.renderViews.first.debugLayer! as OffsetLayer;
    await t.runAsync(() async => (await layer.toImage(Offset.zero & t.view.physicalSize)).dispose());
  }
  w.stop();
  // ignore: avoid_print
  print('SMOOTH $name ${(w.elapsedMicroseconds / 40000).toStringAsFixed(1)} ms');
}

final _horses = [
  for (final (i, h) in ['Alpha du Nord', 'Belle Étoile', 'Cador', 'Dame Blanche', 'Éclair', 'Fanfaron', 'Galant', 'Hirondelle'].indexed)
    {'n': i + 1, 'h': h, 'j': 'Jockey ${i + 1}', 'f': ['1a1a2a1a3a', '7aDa0a4a6a', '2a1a5a3a4a', '3a4a1a6a0a', '9a0a8aDa7a', '', '5a2a7a3a1a', 'Da0a9a0a8a'][i], 'out': i == 5, 'win': i == 5 ? 0 : [2.6, 9.0, 4.2, 5.5, 14.0, 0, 7.5, 21.0][i], 'top2': i == 5 ? 0 : [1.55, 3.6, 2.05, 2.5, 5.3, 0, 3.15, 7.6][i], 'top3': i == 5 ? 0 : [1.4, 3.0, 1.8, 2.13, 4.25, 0, 2.63, 6.0][i], 'place': i == 5 ? 0 : [1.4, 3.0, 1.8, 2.13, 4.25, 0, 2.63, 6.0][i]},
];

/// Tables as they look in a dinar match between two people.
class _DinarTawla extends LocalTawla {
  _DinarTawla() : super(level: 1, target: 1, myName: '', myAvatar: '');
  @override
  List<String> get names => const ['حيدر البصري', 'محمود الموصلي'];
  @override
  List<String> get avatars => const ['', ''];
  @override
  bool get online => true;
  @override
  int get stake => 25000;
  @override
  int get prize => 47500;
}

class _DinarDomino extends LocalDomino {
  _DinarDomino() : super(level: 1, target: 101, myName: '', myAvatar: '');
  @override
  List<String> get names => const ['حيدر البصري', 'محمود الموصلي'];
  @override
  List<String> get avatars => const ['', ''];
  @override
  bool get online => true;
  @override
  int get stake => 2000;
  @override
  int get prize => 3800;
}

/// A 51 table set by the test, that remembers what the player sent.
class _Staged extends CardsController {
  _Staged() {
    show(melds: false);
  }
  final sent = <Map<String, dynamic>>[];
  CardView? _v;
  DominoResult? _r;

  void show({required bool melds}) {
    _v = CardView.fromJson({
      'seat': 0, 'variant': 'c51', 'turn': 0, 'phase': 'play', 'taken': -1, 'moveNo': melds ? 2 : 1, 'roundNo': 1, 'stock': 60,
      // four aces, 9 10 J Q of spades, and loose cards
      'hand': melds ? [39, 15, 30, 44, 20] : [0, 13, 26, 39, 8, 9, 10, 11, 15, 30, 44, 20],
      'oppCount': 7, 'discard': [33], 'discardCount': 4, 'opened': [melds, true], 'scores': [22, 48],
      'last': {'seat': melds ? 0 : 1, 'kind': melds ? 'open' : 'discard', 'card': -1, 'meld': melds ? 3 : -1},
      'melds': [
        {'mine': false, 'kind': 'run', 'cards': [16, 17, 18, 19], 'reps': [104, 105, 106, 107]},
        {'mine': false, 'kind': 'set', 'cards': [12, 25, 38], 'reps': [13, 113, 213]},
        if (melds) {'mine': true, 'kind': 'set', 'cards': [0, 13, 26], 'reps': [1, 101, 201]},
        if (melds) {'mine': true, 'kind': 'run', 'cards': [8, 9, 10, 11], 'reps': [9, 10, 11, 12]},
      ],
    });
    notifyListeners();
  }

  void end() {
    _r = const DominoResult(won: true, reason: 'finished', scores: [1, 0]);
    notifyListeners();
  }

  @override
  CardView? get view => _v;
  @override
  List<String> get names => const ['Haedir', 'Noor'];
  @override
  List<String> get avatars => const ['', ''];
  @override
  bool get online => false;
  @override
  int get prize => 0;
  @override
  DateTime? get deadline => null;
  @override
  Duration get turnTotal => const Duration(seconds: 45);
  @override
  bool get opponentConnected => true;
  @override
  DominoResult? get result => _r;
  @override
  void act(Map<String, dynamic> action) => sent.add(action);
  @override
  void nextRound() {}
  @override
  void sendEmote(String id) {}
  @override
  Future<void> leave() async {}
}

Future<Map<String, dynamic>> fake(String id, Map<String, dynamic>? p) async {
  switch (id) {
    case 'channel_get':
      return {'on': true, 'title': 'ملخص أهداف الأسبوع', 'id': '', 'parts': 0, 'size': 0, 'url': 'https://example.com/a.mp4'};
    case 'profile_get':
      return {..._profile, 'creator': _fakeCreator};
    case 'match_result':
      return {'over': true, 'status': 'resolved', 'won': true};
    case 'verify_status':
      return {'status': 'none'};
    case 'sales_info':
      return {
        'rate': 1000,
        'minIqd': 10000,
        'maxIqd': 5000000,
        'methods': [
          {'id': 'zaincash', 'label': 'زين كاش', 'kind': 'transfer', 'number': '07700000000', 'name': 'RivalX', 'note': ''},
          {'id': 'fib', 'label': 'FIB', 'kind': 'transfer', 'number': '7000000000', 'name': 'RivalX', 'note': ''},
          {'id': 'superqi', 'label': 'سوبر كي', 'kind': 'transfer', 'number': '7111111111', 'name': 'RivalX', 'note': ''},
        ]
      };
    case 'purchase_mine':
      return {
        'orders': [
          {'id': 'PO481204417', 'methodLabel': 'زين كاش', 'iqd': 250000, 'coins': 250000, 'status': 'pending', 'note': ''},
          {'id': 'PO481100982', 'methodLabel': 'رصيد آسيا سيل', 'iqd': 25000, 'coins': 25000, 'status': 'approved', 'note': ''},
          {'id': 'PO480977310', 'methodLabel': 'FIB', 'iqd': 50000, 'coins': 50000, 'status': 'rejected', 'note': 'لم يصل المبلغ'},
        ]
      };
    case 'wallet_info':
      return {'walletId': '482913675', 'hasPin': true, 'coins': 2480, 'p2p': true, 'perTransferMax': 1000, 'dailyMax': 3000, 'sentToday': 300};
    case 'wallet_lookup':
      return {'walletId': p?['walletId'], 'username': 'Ali_Star', 'avatar': '', 'verified': true, 'since': 1760000000};
    case 'wallet_transfer':
      return {
        'tx': 'RX4820917365',
        'kind': 'transfer',
        'at': _now,
        'amount': p?['amount'],
        'note': p?['note'],
        'from': {'walletId': '482913675', 'username': 'Haedir', 'avatar': ''},
        'to': {'walletId': p?['to'], 'username': 'Ali_Star', 'avatar': '', 'verified': true},
        'senderBalanceAfter': 2480 - (p?['amount'] as int),
        'direction': 'out',
      };
    case 'challenge_list':
      return {
        'challenges': [
          {'id': 'c1', 'game': 'tawla', 'mode': 'single', 'stake': 1000, 'status': 'open', 'prize': 1900, 'creator': {'userId': 'u_Ali_Star', 'username': 'Ali_Star'}, 'createdAt': _now},
          {'id': 'c2', 'game': 'cards51', 'mode': 'kon_101', 'stake': 5000, 'status': 'open', 'prize': 9500, 'creator': {'userId': 'u_Noor', 'username': 'Noor'}, 'createdAt': _now},
          {'id': 'c3', 'game': 'domino', 'mode': 'to_101', 'stake': 2000, 'status': 'open', 'prize': 3800, 'creator': {'userId': 'u_Mustafa', 'username': 'Mustafa'}, 'createdAt': _now},
        ]
      };
    case 'odds_live':
      return {
        'on': true,
        'exact': realOdds,
        'at': DateTime.now().millisecondsSinceEpoch,
        'items': realOdds ? {'x1': {'s': [0.86, 2.01], 'x': {'1x2': {'Home': 5.96, 'Draw': 4.725, 'Away': 1.572}, 'total': {'Over 2.5': 1.7, 'Under 2.5': 2.2}}}} : <String, dynamic>{},
      };
    case 'races_home':
      return {
        'races': [
          if (_soon) {'id': 'r9', 'no': 5, 'land': 'fr', 'name': 'Prix du Gard', 'track': 'Vincennes', 'kind': 'trot', 'dist': 2100, 'ts': _now ~/ 1000 + 520, 'st': 'open', 'places': 3, 'runners': _horses},
          {'id': 'r0', 'no': 1, 'land': 'fr', 'name': 'Prix de Paris', 'track': 'Vincennes', 'kind': 'trot', 'dist': 4150, 'ts': _now ~/ 1000 - 7200, 'st': 'done', 'places': 3, 'order': [4, 1, 7], 'runners': _horses},
          {'id': 'r1', 'no': 4, 'land': 'fr', 'px': 'PMU 08:21', 'name': "Prix d'Amérique", 'track': 'Vincennes', 'kind': 'trot', 'surf': 'cinder', 'rope': 'left', 'purse': 75000, 'markets': [for (final b in RaceBet.all) b.id], 'dist': 2700, 'ts': _now ~/ 1000 + 5400, 'st': 'open', 'places': 3, 'order': [], 'runners': _horses},
          {'id': 'r2', 'no': 2, 'land': 'fr', 'name': 'Grand Prix de Pau', 'track': 'Pau', 'kind': 'jump', 'dist': 5300, 'ts': _now ~/ 1000 + 9000, 'st': 'open', 'places': 3, 'order': [], 'runners': _horses},
        ]
      };
    case 'calls_home':
      return {
        'points': 1850,
        'min': 10,
        'calls': [
          {'id': 'k1', 'name': 'Ali_Star', 'isMine': false, 'race': 'r1', 'rname': "Prix d'Amérique", 'track': 'Vincennes', 'ts': _now ~/ 1000 + 5400, 'n': 3, 'h': _horses[2]['h'], 'j': _horses[2]['j'], 'kind': 'top3', 'yes': true, 'price': 2, 'pts': 500, 'left': 300, 'cover': 300, 'at': _now + 1000},
          {'id': 'k2', 'name': 'haedir', 'isMine': true, 'race': 'r1', 'rname': "Prix d'Amérique", 'track': 'Vincennes', 'ts': _now ~/ 1000 + 5400, 'n': 1, 'h': _horses[0]['h'], 'j': _horses[0]['j'], 'kind': 'win', 'yes': false, 'price': 1.5, 'pts': 200, 'left': 200, 'cover': 100, 'at': _now - 1000},
          {'id': 'k3', 'name': 'Noor', 'isMine': false, 'race': 'r1', 'rname': "Prix d'Amérique", 'track': 'Vincennes', 'ts': _now ~/ 1000 + 5400, 'n': 3, 'h': [for (final i in [2, 6, 3]) _horses[i]['h']].join(', '), 'j': '', 'kind': 'race_trio', 'pick': '3-7-4', 'yes': true, 'price': 12, 'pts': 50, 'left': 50, 'cover': 550, 'at': _now - 2000},
        ],
        'slips': [_slip],
      };
    case 'call_create':
      return {'ok': true, 'points': 1350, 'slip': {..._slip, 'status': 'wait', 'points': 0, 'pays': 0, 'asked': 500, 'rivals': [], 'score': '', 'arr': []}};
    case 'call_take':
      return {'ok': true, 'points': 1700, 'slip': {..._slip, 'id': 's9', 'mine': false, 'yes': false, 'status': 'open', 'points': 150, 'pays': 285, 'rivals': ['Ali_Star'], 'score': '', 'arr': []}};
    case 'race_quote':
      return {'price': 38.4, 'pick': p!['pick']};
    case 'call_refuse':
      return {'ok': true};
    case 'coupon_quote':
      return {'points': 1850, 'min': 10, 'price': 0, 'legs': [for (final l in p!['legs'] as List) {'match': l['match'], 'price': l['price'], 'why': ''}]};
    case 'coupon_place':
      final legs = p!['legs'] as List;
      if (legs.last['price'] == 1.735) return {'changed': true, 'legs': [for (final l in legs) {'match': l['match'], 'price': l['match'] == 'x3' ? 1.72 : l['price'], 'why': ''}]};
      return {'ok': true, 'points': 1350, 'item': _couponSlip};
    case 'pred_quote':
      return {'price': 1.593, 'open': true, 'points': 1850, 'min': 10};
    case 'pred_place':
      return p!['price'] == 1.593
          ? {'changed': true, 'price': 1.612}
          : {'ok': true, 'points': 850, 'item': {'id': 'n', 'h': 'لاتسيو', 'a': 'إنتر', 'market': '1x2', 'pick': 'Home', 'points': 1000, 'price': 1.612, 'pays': 1612, 'status': 'open', 'ts': 1798288200}};
    case 'my_news':
      return {'unread': 2, 'items': [
        {'id': 'n1', 'kind': 'slip', 'status': 'won', 'title': 'مبروك، بطاقتك ربحت', 'body': 'أضفنا 664 نقطة إلى رصيدك من بطاقة رقم 98181559021\nبرشلونة 2 - 1 ريال مدريد', 'at': _now - 60000, 'fresh': true},
        {'id': 'n2', 'kind': 'prize', 'status': 'won', 'title': 'مبروك، ربحت الدومينو', 'body': 'أضفنا 9,000 د.ع إلى رصيدك من الدومينو ضد Ali_Star، بطاقة رقم 4F2A91C0', 'at': _now - 3600000, 'fresh': true},
        {'id': 'n3', 'kind': 'slip', 'status': 'lost', 'title': 'ظهرت نتيجة بطاقتك', 'body': 'بطاقة رقم 98181540038 لم تربح هذه المرة\nقسيمة من 3 مباريات', 'at': _now - 7200000, 'fresh': false},
        {'id': 'n4', 'kind': 'slip', 'status': 'back', 'title': 'رجعت نقاطك', 'body': 'أعدنا 300 نقطة إلى رصيدك من بطاقة رقم 98181522017، تغيّر السعر\nأرسنال × توتنهام', 'at': _now - 9200000, 'fresh': false},
      ]};
    case 'results_home':
      final win = {'name': 'Ali_Star', 'no': '98181559021', 'points': 300, 'pays': 664, 'price': 2.21, 'what': 'برشلونة 2 - 1 ريال مدريد', 'me': false};
      return {
        'days': 3,
        'football': [
          {'id': '77', 'lg': 'l2', 'ts': _now ~/ 1000 - 9000, 'h': 'برشلونة', 'a': 'ريال مدريد', 'score': '2 - 1', 'slips': 4, 'won': 2, 'paid': 1204, 'top': [win, {...win, 'name': 'haedir', 'no': '98181560114', 'pays': 540, 'me': true}]},
          {'id': '78', 'ts': _now ~/ 1000 - 9900, 'h': 'أستون فيلا', 'a': 'ليدز يونايتد', 'score': '0 - 0', 'slips': 1, 'won': 0, 'paid': 0, 'top': []},
        ],
        'races': [
          {'id': 'r9', 'ts': _now ~/ 1000 - 7200, 'name': 'Prix de Paris', 'no': 4, 'track': 'Vincennes', 'arr': [{'n': 4, 'h': 'Dame Blanche', 'j': 'E. Raffin'}, {'n': 1, 'h': 'Idao de Tillard', 'j': 'C. Duvaldestin'}, {'n': 7, 'h': 'Hokkaido Jiel', 'j': 'F. Nivard'}], 'slips': 2, 'won': 1, 'paid': 950, 'top': [{...win, 'pays': 950}]},
        ],
        'winners': [win, {...win, 'name': 'haedir', 'no': '98181560114', 'pays': 540, 'me': true}, {...win, 'name': 'Noor', 'what': 'قسيمة من 3 مباريات', 'pays': 2210}],
      };
    case 'pred_home':
      return {
        'points': 1850,
        'gave': 0,
        'daily': 1000,
        'min': 10,
        'items': [
          _couponSlip,
          {..._couponSlip, 'id': 'c2', 'status': 'review', 'pays': 18200},
          {'id': '1', 'h': 'أستون فيلا', 'a': 'ليدز يونايتد', 'market': '1x2', 'pick': 'Home', 'points': 200, 'price': 1.72, 'pays': 344, 'status': 'open', 'ts': 1798288200},
          {'id': '9', 'h': 'Dame Blanche', 'a': 'Prix de Paris', 'lg': 'race', 'market': 'race_win', 'pick': '4', 'points': 100, 'price': 5.5, 'pays': 550, 'status': 'won', 'score': '4 · 1 · 7', 'ts': 1798200000},
          {'id': '2', 'h': 'إنتر', 'a': 'لاتسيو', 'market': 'total', 'pick': 'Over 2.5', 'points': 300, 'price': 1.849, 'pays': 554, 'status': 'won', 'score': '1 - 2', 'ts': 1797969600},
          {'id': '3', 'h': 'تشيلسي', 'a': 'أستون فيلا', 'market': 'btts', 'pick': 'Yes', 'points': 100, 'price': 1.7, 'pays': 170, 'status': 'lost', 'score': '0 - 2', 'ts': 1797883200},
        ],
        'top': [
          {'rank': 1, 'username': 'Ali_Star', 'points': 4200, 'me': false},
          {'rank': 2, 'username': 'haedir', 'points': 2650, 'me': true},
          {'rank': 3, 'username': 'Noor', 'points': 1900, 'me': false},
        ],
      };
    case 'my_bets':
      return {
        'summary': {'played': 3, 'won': 2, 'lost': 1, 'staked': 11000, 'net': 400, 'active': 1},
        'items': [
          {'id': 'b1', 'game': 'domino', 'mode': 'to_101', 'stake': 1000, 'prize': 1900, 'status': 'resolved', 'result': 'won', 'net': 900, 'rival': 'Ali_Star', 'at': _now - 3600000},
          {'id': 'b2', 'game': 'discs3', 'mode': 'single', 'stake': 5000, 'prize': 9500, 'status': 'resolved', 'result': 'lost', 'net': -5000, 'rival': 'Noor', 'at': _now - 7200000},
          {'id': 'b3', 'game': 'tawla', 'mode': 'single', 'stake': 5000, 'prize': 9500, 'status': 'resolved', 'result': 'won', 'net': 4500, 'rival': 'Zaid', 'at': _now - 90000000},
          {'id': 'b4', 'game': 'cards51', 'mode': 'c51_101', 'stake': 2000, 'prize': 3800, 'status': 'open', 'result': 'active', 'net': 0, 'rival': '', 'at': _now - 60000},
          {'id': 'b5', 'game': 'domino', 'mode': 'round_1', 'stake': 1000, 'prize': 1900, 'status': 'cancelled', 'result': 'refunded', 'net': 0, 'rival': '', 'at': _now - 95000000},
        ]
      };
    case 'matches_live':
      return {
        'matches': [
          {'matchId': 'm1', 'game': 'tawla', 'names': ['Ali_Star', 'Hussein'], 'avatars': ['', ''], 'stake': 100, 'prize': 180, 'watchers': 23},
          {'matchId': 'm2', 'game': 'domino', 'names': ['Noor', 'Zaid'], 'avatars': ['', ''], 'stake': 250, 'prize': 450, 'watchers': 8},
        ]
      };
    case 'top_players':
      return {
        'players': [
          for (final (i, n) in ['Ali_Star', 'Noor', 'Mustafa', 'Zaid', 'Hussein'].indexed) {'rank': i + 1, 'username': n, 'avatar': '', 'wins': 14 - i * 2, 'won': 1200 - i * 150}
        ]
      };
    case 'withdraw_info':
      return {'enabled': true, 'minIqd': 5000, 'maxIqd': 1000000, 'dailyMax': 2000000, 'usedToday': 0, 'leftToday': 2000000, 'balance': 248000, 'methods': [
        {'id': 'zaincash', 'label': 'زين كاش'}, {'id': 'superqi', 'label': 'سوبر كي'}, {'id': 'fib', 'label': 'FIB المصرف الأول'}]};
    case 'withdraw_mine':
      return {'orders': [
        {'id': 'WD481920337', 'at': _now - 3000000, 'amount': 25000, 'method': 'zaincash', 'methodLabel': 'زين كاش', 'account': '••••4567', 'status': 'pending', 'note': '', 'payRef': ''},
        {'id': 'WD118230045', 'at': _now - 90000000, 'amount': 10000, 'method': 'superqi', 'methodLabel': 'سوبر كي', 'account': '••••2222', 'status': 'paid', 'note': '', 'payRef': 'SQ55120'},
      ]};
    case 'wallet_ledger':
      return {
        'items': [
          {'amount': 180, 'reason': 'prize', 'game': 'tawla', 'at': _now - 3600000},
          {'amount': -100, 'reason': 'escrow', 'game': 'tawla', 'at': _now - 4000000},
          {'amount': 450, 'reason': 'prize', 'game': 'domino', 'at': _now - 90000000},
          {'amount': -250, 'reason': 'escrow', 'game': 'domino', 'at': _now - 91000000},
          {'amount': 2000, 'reason': 'gift', 'at': _now - 200000000},
          {'amount': 200, 'reason': 'award', 'at': _now - 300000000},
        ]
      };
  }
  return {};
}

var _soon = false; // a race about to start
final _slip = <String, dynamic>{
  'id': 's1', 'no': '98181559021', 'call': 'k0', 'mine': true, 'rname': 'Prix de Paris', 'track': 'Vincennes', 'ts': _now ~/ 1000 - 7200, 'n': 4, 'h': 'Dame Blanche', 'j': 'E. Raffin',
  'kind': 'top3', 'yes': true, 'price': 2.0, 'asked': 500, 'points': 500, 'pays': 950, 'got': 950, 'rivals': ['Ali_Star', 'Noor'], 'status': 'won', 'score': '4 · 1 · 7', 'rno': 8, 'arr': [for (final n in [4, 1, 7, 3, 2, 5, 8]) {'n': n, 'h': _horses.firstWhere((h) => h['n'] == n)['h'], 'j': _horses.firstWhere((h) => h['n'] == n)['j']}], 'at': _now - 9000000,
};

Widget host(Widget child) => AppScope(
      state: AppState()..profile = Map<String, dynamic>.from(_profile),
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: buildTheme(),
        locale: const Locale('ar'),
        supportedLocales: const [Locale('ar'), Locale('en')],
        localizationsDelegates: const [StringsDelegate(), GlobalMaterialLocalizations.delegate, GlobalWidgetsLocalizations.delegate, GlobalCupertinoLocalizations.delegate],
        home: child,
      ),
    );

Future<void> shoot(WidgetTester t, String name) async {
  await expectLater(find.byType(MaterialApp), matchesGoldenFile('goldens/$name.png'));
}

/// Runs the clock forward in small steps so animations and timers play out.
Future<void> run(WidgetTester t, int ms) async {
  for (var i = 0; i < ms ~/ 16; i++) {
    await t.pump(const Duration(milliseconds: 16));
  }
}

void main() {
  setUpAll(loadFonts);
  DominoSfx.silent = true;
  // there is no sound device in tests: answer the audio plugin's calls quietly
  setUp(() {
    final m = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    for (final ch in ['xyz.luan/audioplayers', 'xyz.luan/audioplayers.global', 'flutter.baseflow.com/vibration']) {
      m.setMockMethodCallHandler(MethodChannel(ch), (_) async => null);
    }
    m.setMockStreamHandler(const EventChannel('xyz.luan/audioplayers.global/events'), MockStreamHandler.inline(onListen: (_, __) {}));
  });

  testWidgets('home, wallet and account pages with sample data', (t) async {
    AppState.fakeServer = fake;
    t.view.physicalSize = const Size(1170, 2532);
    t.view.devicePixelRatio = 3;
    await t.pumpWidget(host(Scaffold(body: HomeScreen(onNavigate: (_) {}))));
    await run(t, 300);
    await shoot(t, 'home_loading');
    await t.runAsync(() => Future.delayed(const Duration(milliseconds: 300)));
    await run(t, 1500);
    await shoot(t, 'home');
    await t.drag(find.byType(ListView).first, const Offset(0, -620));
    await run(t, 900);
    await shoot(t, 'home_games');
    await t.pumpWidget(const SizedBox());
    await t.pumpWidget(host(const Scaffold(body: WalletScreen())));
    await t.runAsync(() => Future.delayed(const Duration(milliseconds: 300)));
    await run(t, 1500);
    await shoot(t, 'wallet');
    await t.pumpWidget(host(const Scaffold(body: ProfileScreen())));
    await t.runAsync(() => Future.delayed(const Duration(milliseconds: 300)));
    await run(t, 800);
    await shoot(t, 'account');
    await t.pumpWidget(const SizedBox());
    await run(t, 2000);
    AppState.fakeServer = null;
  });

  testWidgets('shell, game pages, arena, request and my bets', (t) async {
    AppState.fakeServer = fake;
    t.view.physicalSize = const Size(1170, 2532);
    t.view.devicePixelRatio = 3;
    Future<void> page(Widget w, String name) async {
      await t.pumpWidget(host(w));
      // bundled pictures decode outside the test clock
      for (var i = 0; i < 3; i++) {
        await t.runAsync(() => Future.delayed(const Duration(milliseconds: 250)));
        await run(t, 400);
      }
      await shoot(t, name);
    }

    await page(const Shell(), 'shell');
    final now = DateTime.now().millisecondsSinceEpoch ~/ 1000;
    SportsData.seed({
      'leagues': {
        'l1': {'ar': 'الدوري الإنجليزي الممتاز'},
        'l2': {'ar': 'الدوري الإسباني'},
      },
      'matches': [
        {'id': 1, 'lg': 'l1', 'ts': now - 3000, 'st': '2H', 'min': 61, 'gh': 2, 'ga': 1, 'h': {'ar': 'ليفربول'}, 'a': {'ar': 'تشيلسي'}},
        {'id': 2, 'lg': 'l1', 'ts': now + 5400, 'st': 'NS', 'h': {'ar': 'أرسنال'}, 'a': {'ar': 'توتنهام'}},
        {'id': 3, 'lg': 'l2', 'ts': now + 7200, 'st': 'NS', 'h': {'ar': 'برشلونة'}, 'a': {'ar': 'فالنسيا'}},
        {'id': 4, 'lg': 'l2', 'ts': now - 9000, 'st': 'FT', 'gh': 0, 'ga': 0, 'h': {'ar': 'إشبيلية'}, 'a': {'ar': 'بيتيس'}},
      ],
    });
    await t.pumpWidget(const SizedBox());
    _soon = true;
    await page(const Shell(), 'home_race');
    _soon = false;
    await t.pumpWidget(const SizedBox());
    await page(const Shell(), 'home_live');
    await run(t, 5600);
    await shoot(t, 'home_next');
    await t.drag(find.byType(ListView).first, const Offset(0, -330));
    await run(t, 900);
    await shoot(t, 'home_channel');
    expect(find.text('الرياضة'), findsNothing); // the coupon has its place in the bar
    NavTo.page.value = NavTo.sports;
    await run(t, 600);
    await shoot(t, 'football');
    await t.tap(find.byKey(const ValueKey('sport_races')));
    await run(t, 700);
    await shoot(t, 'races');
    await t.tap(find.text("Prix d'Amérique"));
    await run(t, 700);
    await shoot(t, 'race');
    final racePage = find.byKey(const ValueKey('rc_page'));
    Future<void> to(String key, double dy) async {
      await t.dragUntilVisible(find.byKey(ValueKey(key)), racePage, Offset(0, dy));
      await run(t, 150);
    }

    final tierce = find.byKey(const ValueKey('rc_bet_race_tierce'));
    await t.dragUntilVisible(tierce, find.descendant(of: racePage, matching: find.byType(ListView)), const Offset(120, 0));
    await run(t, 200);
    await t.tap(tierce);
    await run(t, 300);
    await t.timedDrag(racePage, const Offset(0, -220), const Duration(milliseconds: 700));
    await run(t, 300);
    for (final n in [3, 7, 4]) {
      await t.tap(find.byKey(ValueKey('rc_horse_$n')));
      await run(t, 80);
    }
    await run(t, 500);
    await shoot(t, 'race_combo');
    await t.tap(find.byKey(const ValueKey('rc_combo_go')));
    await run(t, 600);
    await shoot(t, 'race_combo_pick');
    Navigator.of(t.element(find.byType(NewCallScreen))).pop();
    await t.pumpWidget(const SizedBox());
    await page(const SportsScreen(), 'races');
    await t.scrollUntilVisible(find.text("Prix d'Amérique"), 120, scrollable: find.byType(Scrollable).last);
    await run(t, 200);
    await t.tap(find.text("Prix d'Amérique"));
    await run(t, 700);
    await to('rc_win_1', -60);
    await t.tap(find.byKey(const ValueKey('rc_win_1')));
    await run(t, 600);
    await shoot(t, 'race_pick');
    Navigator.of(t.element(find.byType(NewCallScreen))).pop();
    await run(t, 500);
    await to('rc_calls', 60);
    await t.tap(find.byKey(const ValueKey('rc_calls')));
    await run(t, 600);
    await shoot(t, 'race_calls');
    await t.tap(find.byKey(const ValueKey('cl_no_k1')));
    await run(t, 500);
    await shoot(t, 'race_refused');
    await t.pumpWidget(const SizedBox());
    await page(const Scaffold(body: ArenaScreen()), 'arena_calls');
    await t.tap(find.byKey(const ValueKey('cl_part_k1')));
    await run(t, 600);
    await shoot(t, 'call_take');
    await t.tap(find.byKey(const ValueKey('cl_take')));
    await run(t, 900);
    await shoot(t, 'slip_took');
    await t.pumpWidget(const SizedBox());
    await page(Scaffold(body: ListView(padding: const EdgeInsets.all(16), children: [LiveScreen(name: 'TOTV Live', title: 'سباقات فينسين', poster: null, onFull: () {})])), 'live_screen');
    await page(SlipScreen(slip: _slip), 'slip_won');
    await page(SlipScreen(slip: {'id': '9', 'h': 'Dame Blanche', 'a': 'Prix de Paris', 'track': 'Vincennes', 'j': 'E. Raffin', 'rno': 8, 'market': 'race_win', 'pick': '4', 'points': 184, 'price': 1.5, 'pays': 276, 'status': 'won', 'score': '4 · 1 · 7', 'arr': _slip['arr'], 'ts': _now ~/ 1000 - 7200, 'at': _now - 7260000}), 'slip_race');
    await page(SlipScreen(slip: const {'id': '2', 'h': 'إنتر', 'a': 'لاتسيو', 'market': 'total', 'pick': 'Over 2.5', 'points': 300, 'price': 1.849, 'pays': 554, 'status': 'won', 'score': '1 - 2', 'ts': 1797969600, 'at': 1797960000000}), 'slip_football');
    await t.pumpWidget(const SizedBox());
    await page(const NewCallScreen(), 'call_new');
    await t.tap(find.byKey(const ValueKey('cl_horse_3')));
    await run(t, 300);
    await t.drag(find.byKey(const ValueKey('cl_page')), const Offset(0, -900));
    await run(t, 600);
    await shoot(t, 'call_new_price');
    await t.tap(find.byKey(const ValueKey('cl_publish')));
    await run(t, 900);
    await shoot(t, 'slip_new');
    await t.pumpWidget(const SizedBox());
    await t.pumpWidget(host(Scaffold(body: Stack(children: [
      const ArenaScreen(),
      ArenaNewsBar(news: const {'kind': 'race', 'from': 'Ali_Star', 'h': 'Dame Blanche', 'n': 4, 'bet': 'top3', 'yes': true, 'price': 2.0}, onOpen: () {}, onClose: () {}),
    ]))));
    await run(t, 900);
    await shoot(t, 'arena_news');
    await t.pumpWidget(const SizedBox());
    Match match() => Match({
          'id': 'x1',
          'lg': 'l1',
          'ts': DateTime.now().millisecondsSinceEpoch ~/ 1000 + 7200,
          'h': {'ar': 'لاتسيو'},
          'a': {'ar': 'إنتر'},
        });
    await page(MatchCenter(m: match(), league: const {'ar': 'كأس السوبر الإيطالي'}), 'match');
    await t.drag(find.byType(CustomScrollView), const Offset(0, -900));
    await run(t, 500);
    await shoot(t, 'match_list');
    await t.pumpWidget(const SizedBox());
    await page(MatchCenter(m: match(), league: const {'ar': 'كأس السوبر الإيطالي'}), 'match');
    await t.tap(find.text('فوز 1').first);
    await run(t, 600);
    await t.enterText(find.byKey(const ValueKey('pd_amount')), '1000');
    await run(t, 300);
    await shoot(t, 'match_pick');
    await t.tap(find.byKey(const ValueKey('pd_go')));
    await run(t, 600);
    await shoot(t, 'match_pick_changed');
    await t.tap(find.byKey(const ValueKey('pd_go')));
    await run(t, 900);
    expect(find.byKey(const ValueKey('pd_go')), findsNothing);
    await t.pumpWidget(const SizedBox());
    // the coupon: add from a match, replace its choice, a changed price asks, then the receipt
    Coupon.instance
      ..clear()
      ..put(CouponLeg(match: 'x2', ts: 1798297200, h: 'توتنهام', a: 'بورنموث', hl: '', al: '', market: 'total', pick: 'Over 2.5', price: 2.1));
    await page(MatchCenter(m: match(), league: const {'ar': 'كأس السوبر الإيطالي'}), 'match_coupon_before');
    await t.tap(find.text('فوز 1').first);
    await run(t, 600);
    await t.ensureVisible(find.byKey(const ValueKey('cp_add')));
    await run(t, 200);
    await shoot(t, 'coupon_add');
    await t.tap(find.byKey(const ValueKey('cp_add')));
    await run(t, 900);
    expect(Coupon.instance.legs.length, 2);
    await shoot(t, 'coupon_added');
    await run(t, 4000);
    await t.tap(find.text('فوز 2').first);
    await run(t, 600);
    await t.ensureVisible(find.byKey(const ValueKey('cp_add')));
    await run(t, 200);
    await t.tap(find.byKey(const ValueKey('cp_add')));
    await run(t, 600);
    await shoot(t, 'coupon_replace');
    await t.tap(find.byKey(const ValueKey('cp_replace')));
    await run(t, 900);
    expect(Coupon.instance.legs.length, 2);
    expect(Coupon.instance.of('x1')!.pick, 'Away');
    await t.pumpWidget(const SizedBox());
    Coupon.instance.put(CouponLeg(match: 'x3', ts: 1798297200, h: 'إيبسويتش', a: 'برينتفورد', hl: '', al: '', market: '1x2', pick: 'Away', price: 1.735));
    await page(const Shell(), 'coupon_home');
    await t.tap(find.byKey(const ValueKey('nav_coupon')));
    await run(t, 700);
    await shoot(t, 'coupon');
    await t.tap(find.byKey(const ValueKey('cp_handle')));
    await run(t, 500);
    await shoot(t, 'coupon_closed');
    await t.tap(find.byKey(const ValueKey('cp_handle')));
    await run(t, 500);
    await t.tap(find.byKey(const ValueKey('cp_tab_true')));
    await run(t, 400);
    await shoot(t, 'coupon_rules');
    await t.tap(find.byKey(const ValueKey('cp_tab_false')));
    await run(t, 400);
    await t.tap(find.byKey(const ValueKey('cp_kind')));
    await run(t, 500);
    await t.tap(find.text('أحادي').last);
    await run(t, 500);
    expect(Coupon.instance.apart, true);
    await shoot(t, 'coupon_singles');
    Coupon.instance.setApart(false);
    await run(t, 300);
    await t.tap(find.byKey(const ValueKey('cp_gear')));
    await run(t, 500);
    await shoot(t, 'coupon_settings');
    await t.tap(find.byKey(const ValueKey('cp_up_false')));
    await run(t, 500);
    await t.tap(find.byKey(const ValueKey('cp_go')));
    await run(t, 600);
    expect(Coupon.instance.of('x3')!.price, 1.72);
    await shoot(t, 'coupon_changed');
    final rid = Coupon.instance.rid;
    expect(RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$').hasMatch(rid), true);
    await t.tap(find.byKey(const ValueKey('cp_go')));
    await run(t, 900);
    expect(Coupon.instance.legs, isEmpty);
    await shoot(t, 'coupon_slip');
    await t.pumpWidget(const SizedBox());
    await page(const CouponPage(), 'coupon_empty');
    await t.pumpWidget(const SizedBox());
    await page(SlipScreen(slip: {..._couponSlip, 'status': 'review', 'legs': [for (final l in _couponSlip['legs'] as List) {...l as Map, 'st': null, 'score': null}..removeWhere((k, v) => v == null)]}), 'slip_review');
    await t.pumpWidget(const SizedBox());
    realOdds = true;
    await page(MatchCenter(m: match(), league: const {'ar': 'كأس السوبر الإيطالي'}), 'match_real');
    expect(find.text('5.96'), findsWidgets);
    expect(find.byKey(const ValueKey('mk_1x2')), findsOneWidget);
    expect(find.byKey(const ValueKey('mk_dc')), findsNothing); // no price from the bookmaker: closed
    expect(find.text('4.725'), findsWidgets);
    expect(find.text('1.572'), findsWidgets);
    realOdds = false;
    await t.pumpWidget(const SizedBox());
    LiveOdds.instance.items = const {};
    LiveOdds.instance.exact = false;
    await page(const PredictionsPage(), 'predictions');
    await t.tap(find.byKey(const ValueKey('pd_board')));
    await run(t, 300);
    await shoot(t, 'predictions_week');
    await t.pumpWidget(const SizedBox());
    RxColors.dark = true;
    await page(const Shell(), 'black_home');
    await t.pumpWidget(const SizedBox());
    await page(MatchCenter(m: match(), league: const {'ar': 'كأس السوبر الإيطالي'}), 'black_match');
    await t.pumpWidget(const SizedBox());
    await page(const Scaffold(body: ProfileScreen()), 'black_account');
    await t.pumpWidget(const SizedBox());
    await page(const GameScreen(gameId: 'domino'), 'black_game');
    await t.pumpWidget(const SizedBox());
    await page(const Scaffold(body: WalletScreen()), 'black_wallet');
    await t.pumpWidget(const SizedBox());
    await page(const ArenaScreen(), 'black_arena');
    await t.pumpWidget(const SizedBox());
    RxColors.dark = false;
    // lost connections, leaving, sound: the same on every table
    {
      final app = AppState()
        ..lang = 'ar'
        ..profile = Map<String, dynamic>.from(_profile);
      final link = MatchLink(app: app, matchId: 'x', onData: (_) {}, onGone: (_) {})
        ..online = true
        ..everOnline = true
        ..waits = [null, DateTime.now().add(const Duration(minutes: 2, seconds: 41))];
      Widget table(MatchLink l) => Builder(
            builder: (context) => Scaffold(
              backgroundColor: const Color(0xFF0B2A20),
              body: Stack(children: [
                Center(
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    MicButton(link: l),
                    const SizedBox(width: 12),
                    GameAudioBar(link: l),
                    TextButton(onPressed: () => askToLeave(context, l), child: const Text('leave')),
                  ]),
                ),
                Positioned.fill(child: TableWatch(link: l)),
              ]),
            ),
          );
      await page(table(link), 'rival_away');
      await t.tap(find.byKey(const ValueKey('ga_volume')));
      await run(t, 600);
      await shoot(t, 'sound_sheet');
      await t.pumpWidget(const SizedBox());
      await page(table(link), 'rival_away');
      await t.tap(find.text('leave'));
      await run(t, 600);
      await shoot(t, 'leave_sheet');
      await t.pumpWidget(const SizedBox());
      link.online = false;
      await page(table(link), 'me_away');
      await t.pumpWidget(const SizedBox());
      app.activeMatch = {'id': 'c1', 'matchId': 'm1', 'game': 'tawla', 'stake': 5000, 'prize': 9500, 'rival': 'Ali_Star'};
      await t.pumpWidget(AppScope(state: app, child: const RivalXApp(home: Shell())));
      await run(t, 900);
      expect(find.byKey(const ValueKey('active_strip')), findsOneWidget);
      await shoot(t, 'active_game');
      await t.tapAt(const Offset(195, 80));
      await run(t, 500);
      await shoot(t, 'active_strip');
      await t.pumpWidget(const SizedBox());
      await run(t, 300);
    }
    await page(const ResultsScreen(), 'results');
    await t.tap(find.byKey(const ValueKey('rs_tab_1')));
    await run(t, 300);
    await shoot(t, 'results_races');
    await t.tap(find.byKey(const ValueKey('rs_tab_2')));
    await run(t, 300);
    await shoot(t, 'results_winners');
    await t.pumpWidget(const SizedBox());
    await page(UpdateScreen(AppUpdate(10162, '0.2.162', 'إشعار بكل بطاقة تربحها\nصفحة النتائج والفائزين', false, 20571824, const [])), 'update');
    await t.pumpWidget(const SizedBox());
    await page(const NewsScreen(), 'news');
    await t.pumpWidget(const SizedBox());
    await page(const BetsScreen(), 'bets_kinds');
    await t.tap(find.byKey(const ValueKey('bets_kind_sport')));
    await run(t, 300);
    await shoot(t, 'bets_sport');
    await t.pumpWidget(const SizedBox());
    // the switch in the account page changes the whole app at once
    RxColors.dark = true;
    await t.pumpWidget(AppScope(
      state: AppState()
        ..lang = 'ar'
        ..profile = Map<String, dynamic>.from(_profile),
      child: const RivalXApp(home: Scaffold(body: ProfileScreen())),
    ));
    await run(t, 600);
    await t.scrollUntilVisible(find.byKey(const ValueKey('night')), 200, scrollable: find.byType(Scrollable).first);
    await run(t, 300);
    await t.drag(find.byType(Scrollable).first, const Offset(0, -200));
    await run(t, 300);
    await shoot(t, 'night_on');
    await t.tap(find.byKey(const ValueKey('night')));
    await run(t, 600);
    expect(RxColors.dark, isFalse);
    await shoot(t, 'night_off');
    await t.pumpWidget(const SizedBox());
    RxColors.dark = false;
    await t.pumpWidget(const SizedBox());
    for (final id in ['domino', 'discs3', 'tawla', 'cards51', 'cs2']) {
      await page(GameScreen(key: ValueKey(id), gameId: id), 'game_$id');
      await t.pumpWidget(const SizedBox());
    }
    await page(const GameScreen(gameId: 'discs3'), 'game_discs3');
    await t.tap(find.byKey(const ValueKey('rules')));
    await run(t, 600);
    await shoot(t, 'rules');
    await t.pumpWidget(const SizedBox());
    await page(const ArenaScreen(), 'arena');
    await t.drag(find.byType(ListView).first, const Offset(0, -330));
    await run(t, 700);
    await t.tap(find.text('اقبل').first);
    await run(t, 600);
    await shoot(t, 'request');
    await t.pumpWidget(const SizedBox());
    await page(const ArenaScreen(), 'arena');
    await t.tap(find.text('تحدٍّ جديد'));
    await run(t, 600);
    await shoot(t, 'new_challenge');
    await t.pumpWidget(const SizedBox());
    await page(const BetsScreen(), 'bets');
    await t.pumpWidget(const SizedBox());
    await page(const SearchScreen(id: 'x', game: 'domino', stake: 1000), 'search');
    await t.pumpWidget(const SizedBox());
    await run(t, 2000);
    AppState.fakeServer = null;
  });

  testWidgets('wallet: send by number, confirm with PIN, the receipt', (t) async {
    AppState.fakeServer = fake;
    t.view.physicalSize = const Size(1170, 2532);
    t.view.devicePixelRatio = 3;
    await t.pumpWidget(host(const SendScreen()));
    await run(t, 300);
    await t.enterText(find.byKey(const ValueKey('send_id')), '731554208');
    await run(t, 600);
    for (final k in ['2', '5', '0']) {
      await t.tap(find.byKey(ValueKey('key_$k')));
      await t.pump();
    }
    await t.enterText(find.byType(TextField).last, 'مبروك الفوز');
    FocusManager.instance.primaryFocus?.unfocus();
    await run(t, 500);
    await shoot(t, 'send_amount');
    await t.tap(find.byKey(const ValueKey('send_continue')));
    await run(t, 700);
    await shoot(t, 'send_confirm');
    await t.tap(find.byKey(const ValueKey('confirm_send')));
    await run(t, 400);
    for (final k in ['4', '8', '2', '6', '1']) {
      await t.tap(find.byKey(ValueKey('key_$k')).last);
      await t.pump();
    }
    await run(t, 200);
    await shoot(t, 'send_pin');
    await t.tap(find.byKey(const ValueKey('key_9')).last);
    await run(t, 1600);
    await shoot(t, 'receipt');
    await t.pumpWidget(const SizedBox());
    await t.pumpWidget(host(const ReceiveScreen()));
    await run(t, 400);
    await shoot(t, 'receive');
    await t.pumpWidget(const SizedBox());
    await t.pumpWidget(host(const PinSetupScreen()));
    await run(t, 300);
    for (final k in ['4', '8', '2']) {
      await t.tap(find.byKey(ValueKey('key_$k')));
      await t.pump();
    }
    await run(t, 200);
    await shoot(t, 'pin_setup');
    await t.pumpWidget(const SizedBox());
    await run(t, 500);
    AppState.fakeServer = null;
  });

  testWidgets('celebrity: wallet with buying, the buy page', (t) async {
    AppState.fakeServer = fake;
    _fakeCreator = true;
    t.view.physicalSize = const Size(1170, 2532);
    t.view.devicePixelRatio = 3;
    await t.pumpWidget(host(const Scaffold(body: WalletScreen())));
    await t.runAsync(() => Future.delayed(const Duration(milliseconds: 300)));
    await run(t, 1500);
    await shoot(t, 'creator_wallet');
    await t.pumpWidget(const SizedBox());
    await t.pumpWidget(host(const BuyScreen()));
    await run(t, 400);
    await shoot(t, 'buy');
    await t.tap(find.byKey(const ValueKey('dp_zaincash')));
    await run(t, 500);
    await t.enterText(find.byKey(const ValueKey('dp_amount')), '50000');
    FocusManager.instance.primaryFocus?.unfocus();
    await run(t, 300);
    await shoot(t, 'buy_amount');
    await t.tap(find.text('التالي'));
    await run(t, 500);
    await shoot(t, 'buy_pay');
    await t.tap(find.text('حوّلت المبلغ'));
    await run(t, 500);
    await shoot(t, 'buy_receipt');
    await t.pumpWidget(const SizedBox());
    await run(t, 500);
    _fakeCreator = false;
    AppState.fakeServer = null;
  });

  testWidgets('deposit and withdraw for every player', (t) async {
    AppState.fakeServer = fake;
    t.view.physicalSize = const Size(1170, 2532);
    t.view.devicePixelRatio = 3;
    await t.pumpWidget(host(const WithdrawScreen()));
    await t.runAsync(() => Future.delayed(const Duration(milliseconds: 300)));
    await run(t, 600);
    await t.enterText(find.byKey(const ValueKey('wd_amount')), '25000');
    FocusManager.instance.primaryFocus?.unfocus();
    await run(t, 400);
    await shoot(t, 'withdraw');
    await t.pumpWidget(const SizedBox());
    await run(t, 300);
    AppState.fakeServer = null;
  });

  testWidgets('visitor gate and verification request', (t) async {
    AppState.fakeServer = fake;
    t.view.physicalSize = const Size(1170, 2532);
    t.view.devicePixelRatio = 3;
    await t.pumpWidget(host(const Scaffold(body: GuestGate(title: 'المحفظة'))));
    await run(t, 300);
    await shoot(t, 'guest_gate');
    await t.pumpWidget(const SizedBox());
    await t.pumpWidget(host(const VerifyScreen()));
    await run(t, 500);
    await shoot(t, 'verify');
    await t.pumpWidget(const SizedBox());
    await run(t, 300);
    AppState.fakeServer = null;
  });

  testWidgets('tawla: landscape table, a real dice throw, the computer answers', (t) async {
    t.view.physicalSize = const Size(2532, 1170);
    t.view.devicePixelRatio = 3;
    final c = LocalTawla(level: 1, target: 1, myName: 'Haedir', myAvatar: '');
    await t.runAsync(TawlaArt.load);
    await t.pumpWidget(host(TawlaTableScreen(controller: c)));
    await run(t, 600);
    await t.runAsync(() => Future.delayed(const Duration(milliseconds: 1500))); // the board's picture comes in
    await run(t, 300);
    await shoot(t, 'tawla_start');
    await smooth(t, 'tawla_wait');
    // play a few turns: I roll and play the first legal moves, the computer answers
    for (var turn = 0; turn < 3; turn++) {
      final v = c.view;
      if (v.myTurn && v.phase == 'roll') {
        c.roll();
        await run(t, 1500);
        if (turn == 0) await shoot(t, 'tawla_dice');
        if (turn == 0) await smooth(t, 'tawla_move');
        var guard = 0;
        while (c.view.myTurn && c.view.phase == 'move' && c.view.legal.isNotEmpty && guard++ < 6) {
          final m = c.view.legal.first;
          c.move(m.from, m.to);
          await run(t, 500);
        }
        if (c.view.phase == 'confirm') c.done();
      }
      // the computer's turn (it thinks in the background)
      for (var w = 0; w < 30 && !(c.view.myTurn) && c.result == null; w++) {
        await t.runAsync(() => Future.delayed(const Duration(milliseconds: 120)));
        await run(t, 1200);
      }
      expect(c.view.myTurn || c.result != null, true, reason: 'the computer must finish its turn');
    }
    await shoot(t, 'tawla_after');
    await t.pumpWidget(const SizedBox());
    await run(t, 2500);
    c.dispose();
  });

  testWidgets('marboot: the table, a throw from the cup, discs move', (t) async {
    t.view.physicalSize = const Size(1170, 2532);
    t.view.devicePixelRatio = 3;
    await t.pumpWidget(host(const DiscsScreen(need: 1, myName: 'Haedir', myAvatar: '', botName: 'Pro Bot')));
    await run(t, 300);
    await shoot(t, 'marboot_start');
    await smooth(t, 'dice');
    // let both sides throw a few times
    for (var i = 0; i < 6; i++) {
      final cup = find.byType(ThrowButton);
      expect(cup, findsOneWidget);
      await t.tap(cup, warnIfMissed: false);
      await run(t, 300);
      if (i == 0) await shoot(t, 'marboot_shake');
      if (i == 0) await smooth(t, 'dice_throw');
      await run(t, 4500);
      if (i == 0) await shoot(t, 'marboot_result');
    }
    await shoot(t, 'marboot_after');
    await t.pumpWidget(const SizedBox());
    await run(t, 2000);
  });

  testWidgets('cards: the table and the hand', (t) async {
    t.view.physicalSize = const Size(2532, 1170);
    t.view.devicePixelRatio = 3;
    final c = LocalCards(variant: 'kon', need: 1, level: 1, myName: 'Haedir', myAvatar: '');
    await t.pumpWidget(host(CardsTableScreen(controller: c)));
    await run(t, 3000);
    await shoot(t, 'cards_konkan');
    await smooth(t, 'cards');
    // a card follows the finger and the others make room
    final hand = find.byType(HandView);
    final r = t.getRect(hand);
    List<int> ids() => t.widget<HandView>(hand).ids;
    final first = ids().first;
    final g = await t.startGesture(Offset(r.left + 40, r.bottom - 30));
    for (var i = 1; i <= 12; i++) {
      await g.moveBy(Offset(r.width * .5 / 12, 0));
      await t.pump(const Duration(milliseconds: 16));
    }
    await run(t, 200);
    await shoot(t, 'cards_drag');
    await smooth(t, 'cards_drag');
    await g.up();
    await run(t, 500);
    expect(ids().indexOf(first), greaterThan(3), reason: 'the card stays where it was dropped');
    // my turn: draw when needed, then throw a card by dragging it onto the table
    for (var i = 0; i < 20 && !c.view!.myTurn; i++) {
      await run(t, 400);
    }
    if (c.view!.phase == 'draw') c.act({'a': 'draw'});
    await run(t, 600);
    final n = ids().length;
    final up = await t.startGesture(Offset(r.left + 40, r.bottom - 30));
    for (var i = 1; i <= 8; i++) {
      await up.moveBy(const Offset(22, -20));
      await t.pump(const Duration(milliseconds: 16));
    }
    await shoot(t, 'cards_throw');
    await up.up();
    await run(t, 60);
    expect(ids().length, n - 1, reason: 'the thrown card leaves the hand');
    await run(t, 500);
    // upright (the web app on a phone held upright)
    t.view.physicalSize = const Size(1170, 2532);
    await run(t, 600);
    await shoot(t, 'cards_upright');
    await t.pumpWidget(const SizedBox());
    await run(t, 2000);
    c.dispose();
  });

  testWidgets('51: the player chooses what to lay down, on his own side', (t) async {
    t.view.physicalSize = const Size(2532, 1170);
    t.view.devicePixelRatio = 3;
    final c = _Staged();
    await t.pumpWidget(host(CardsTableScreen(controller: c)));
    await run(t, 1600);
    // the big button lifts the best cards first and plays nothing
    await t.tap(find.textContaining('اختر النزول'));
    await run(t, 300);
    expect(c.sent, isEmpty);
    await shoot(t, 'cards_pick');
    // one card dropped from a set of four stays in the hand
    final hand = find.byType(HandView);
    t.widget<HandView>(hand).onTap(39);
    await run(t, 400);
    await t.tap(find.textContaining('انزل ·'));
    await run(t, 100);
    expect(c.sent.single['a'], 'open');
    expect([for (final g in c.sent.single['melds'] as List) ...g as List], isNot(contains(39)));
    c.show(melds: true);
    await run(t, 900);
    await shoot(t, 'cards_sides');
    t.view.physicalSize = const Size(1170, 2532);
    await run(t, 500);
    await shoot(t, 'cards_sides_upright');
    t.view.physicalSize = const Size(2532, 1170);
    c.end();
    await run(t, 600);
    expect(find.byType(RxButton), findsNothing, reason: 'the last move is seen first');
    await run(t, 3200);
    await shoot(t, 'match_end');
    await t.pumpWidget(const SizedBox());
    await run(t, 4500);
    c.dispose();
  });

  testWidgets('the end of a dinar match: winner, prize, wallet', (t) async {
    AppState.fakeServer = fake;
    addTearDown(() => AppState.fakeServer = null);
    t.view.physicalSize = const Size(2532, 1170);
    t.view.devicePixelRatio = 3;
    for (final won in [true, false]) {
      await t.pumpWidget(host(Scaffold(
        backgroundColor: const Color(0xFF07231A),
        body: MatchEnd(
          key: ValueKey(won),
          result: DominoResult(won: won, reason: won ? 'opponent_resigned' : 'finished', scores: const [], prize: 9500, stake: 5000),
          me: 0,
          names: const ['Haedir', 'Noor'],
          avatars: const ['', ''],
          scores: const [101, 64],
          game: 'domino',
          matchId: 'm1',
        ),
      )));
      await run(t, 3600);
      expect(find.textContaining('رصيدك الآن'), findsOneWidget);
      await shoot(t, won ? 'match_end_won' : 'match_end_lost');
    }
    await t.pumpWidget(const SizedBox());
    await run(t, 4500);
  });

  testWidgets('dinar tables: both names and what is played for', (t) async {
    t.view.physicalSize = const Size(2532, 1170);
    t.view.devicePixelRatio = 3;
    await t.runAsync(TawlaArt.load);
    await t.runAsync(DominoArt.load);
    final a = _DinarTawla();
    await t.pumpWidget(host(TawlaTableScreen(controller: a)));
    await run(t, 400);
    await t.runAsync(() => Future.delayed(const Duration(milliseconds: 1500)));
    await run(t, 300);
    await shoot(t, 'dinar_tawla');
    await t.pumpWidget(const SizedBox());
    await run(t, 2500);
    a.dispose();
    final d = _DinarDomino();
    await t.pumpWidget(host(DominoTableScreen(controller: d)));
    await run(t, 400);
    await t.runAsync(() => Future.delayed(const Duration(milliseconds: 1500)));
    for (var n = 0; n < 40 && d.result == null && d.view.phase == 'play' && d.view.armL.length + d.view.armR.length < 6; n++) {
      final v = d.view;
      if (v.myTurn && v.legal.isNotEmpty) {
        d.play(v.legal.first);
      } else if (v.myTurn && v.canDraw) {
        d.draw();
      }
      await run(t, 1700);
    }
    await run(t, 2600);
    await shoot(t, 'dinar_domino');
    // a small old phone
    t.view.physicalSize = const Size(1136, 640);
    t.view.devicePixelRatio = 2;
    await run(t, 600);
    await shoot(t, 'dinar_domino_small');
    await t.pumpWidget(const SizedBox());
    await run(t, 2500);
    d.dispose();
    final b = _DinarTawla();
    await t.pumpWidget(host(TawlaTableScreen(controller: b)));
    await run(t, 400);
    await t.runAsync(() => Future.delayed(const Duration(milliseconds: 1200)));
    await run(t, 300);
    await shoot(t, 'dinar_tawla_small');
    await t.pumpWidget(const SizedBox());
    await run(t, 2500);
    b.dispose();
  });

  testWidgets('domino: sideways table and hand', (t) async {
    t.view.physicalSize = const Size(2532, 1170);
    t.view.devicePixelRatio = 3;
    final c = LocalDomino(level: 1, target: 1, myName: 'Haedir', myAvatar: '');
    await t.pumpWidget(host(DominoTableScreen(controller: c)));
    await run(t, 2500);
    await shoot(t, 'domino_landscape');
    await smooth(t, 'domino');
    await t.pumpWidget(const SizedBox());
    await run(t, 2000);
    c.dispose();
  });

  testWidgets('play again: same rival or a new one, the amount can change', (t) async {
    t.view.physicalSize = const Size(2532, 1170);
    t.view.devicePixelRatio = 3;
    await t.pumpWidget(host(Scaffold(
      backgroundColor: const Color(0xFF07231A),
      body: ResultLayout(
        info: Column(mainAxisSize: MainAxisSize.min, children: [Text('فزت!', style: RxText.display(44, color: RxColors.flare)), Text('190+', style: RxText.score(30, color: RxColors.win))]),
        panel: const RematchPanel(game: 'domino', matchId: 'm1', stake: 5000),
      ),
    )));
    await run(t, 600);
    await shoot(t, 'rematch');
  });
}
