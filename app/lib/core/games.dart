/// A game as the control panel describes it (names, images, match types, entries,
/// explanation). The built-in list is only used until the server's content arrives.
class GameInfo {
  GameInfo(this.raw);
  final Map<String, dynamic> raw;

  String get id => raw['id'] as String? ?? '';
  bool get enabled => raw['enabled'] != false;
  bool get isChallenge => (raw['type'] ?? 'challenge') == 'challenge';

  /// Played inside RivalX against the computer or a real player (the server referees).
  bool get inApp => raw['type'] == 'realtime' && (id == 'domino' || id == 'tawla' || id == 'cards51' || id == 'discs3');

  /// Only for fun against the computer: no challenge.
  bool get practiceOnly => raw['practice_only'] == true;

  /// Promo video (mp4) and the photo gallery set in the control panel.
  String get video => raw['video'] as String? ?? '';
  List<Map<String, String>> get gallery => [
        for (final g in (raw['gallery'] as List? ?? const []))
          if (g is Map && (g['url'] ?? '') != '') {'url': '${g['url']}', 'caption_ar': '${g['caption_ar'] ?? ''}', 'caption_en': '${g['caption_en'] ?? ''}'}
      ];

  /// How to open the game itself on the phone (external games).
  String get androidPackage => (raw['android_package'] as String?)?.isNotEmpty == true ? raw['android_package'] as String : (_launch[id]?[0] ?? '');
  String get storeUrl => (raw['store_url'] as String?)?.isNotEmpty == true ? raw['store_url'] as String : (_launch[id]?[1] ?? '');
  static const _launch = {
    'pubgm': ['com.tencent.ig', 'https://play.google.com/store/apps/details?id=com.tencent.ig'],
    'efootball': ['jp.konami.pesam', 'https://play.google.com/store/apps/details?id=jp.konami.pesam'],
  };
  String get icon => raw['icon'] as String? ?? '';
  String get poster => raw['poster'] as String? ?? '';
  String get background => raw['banner'] as String? ?? '';

  String name(bool ar) => (ar ? raw['name_ar'] : raw['name_en']) as String? ?? id;
  String description(bool ar) => (ar ? raw['description_ar'] : raw['description_en']) as String? ?? '';
  List<String> steps(bool ar) => ((ar ? raw['steps_ar'] : raw['steps_en']) as List? ?? const []).whereType<String>().toList();

  List<int> get stakes {
    final list = (raw['stakes'] as List? ?? const []).whereType<num>().map((n) => n.toInt()).where((n) => n >= minStake).toList();
    return list.isEmpty ? [minStake, minStake * 2, minStake * 5, minStake * 10, minStake * 20] : list;
  }

  /// The lowest entry in dinars (the server refuses less).
  int get minStake => (raw['min_stake'] as num?)?.toInt() ?? (id == 'discs3' ? 5000 : 1000);

  List<GameMode> get modes => (raw['modes'] as List? ?? const [])
      .whereType<Map>()
      .map((m) => GameMode(m.cast<String, dynamic>()))
      .toList();
}

class GameMode {
  GameMode(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['id'] as String? ?? '';

  /// Points a domino match of this mode is played to (to_101 = 101, otherwise one round).
  int get target {
    final m = RegExp(r'^(?:to|bo3)_(\d{1,3})$').firstMatch(id);
    return m == null ? 1 : int.parse(m.group(1)!);
  }

  /// Games needed to win the match: 2 for best of three.
  int get need => id.startsWith('bo3_') ? 2 : 1;
  String name(bool ar) => (ar ? raw['name_ar'] : raw['name_en']) as String? ?? id;
  int get players => (raw['players'] as num?)?.toInt() ?? 2;
}

const _img = 'https://haedirasso-star.github.io/rivalx/content/games/';

Map<String, dynamic> _builtin(String id, String ar, String en) => {
      'id': id,
      'name_ar': ar,
      'name_en': en,
      'type': 'challenge',
      'enabled': true,
      'icon': '$_img$id/icon.png',
      'poster': '$_img$id/poster.jpg',
      'banner': '$_img$id/background.jpg',
    };

final builtinGames = [
  GameInfo({..._builtin('discs3', 'النرد', 'Dice'), 'type': 'realtime', 'modes': [
    {'id': 'single', 'name_ar': 'جولة واحدة', 'name_en': 'One round', 'players': 2},
    {'id': 'bo3_2', 'name_ar': 'أفضل من 3', 'name_en': 'Best of 3', 'players': 2},
  ]}),
  GameInfo({..._builtin('tawla', 'طاولي', 'Tawla'), 'type': 'realtime', 'modes': [
    {'id': 'single', 'name_ar': 'مباراة واحدة', 'name_en': 'One game', 'players': 2},
    {'id': 'bo3_2', 'name_ar': 'أفضل من 3', 'name_en': 'Best of 3', 'players': 2},
  ]}),
  GameInfo({..._builtin('domino', 'دومينو', 'Domino'), 'type': 'realtime', 'modes': [
    {'id': 'round_1', 'name_ar': 'جولة سريعة', 'name_en': 'Quick round', 'players': 2},
    {'id': 'to_101', 'name_ar': 'مباراة إلى 101', 'name_en': 'Game to 101', 'players': 2},
    {'id': 'bo3_101', 'name_ar': 'أفضل من 3 (101)', 'name_en': 'Best of 3 (101)', 'players': 2},
  ]}),
  GameInfo(_builtin('pubgm', 'PUBG MOBILE', 'PUBG MOBILE')),
  GameInfo(_builtin('cs2', 'Counter-Strike 2', 'Counter-Strike 2')),
  GameInfo({..._builtin('efootball', 'بيس موبايل eFootball', 'eFootball'), 'video': '${_img}efootball/video.mp4'}),
  GameInfo({..._builtin('cards51', 'ورق 51', '51 Card'), 'type': 'realtime', 'modes': [
    {'id': 'c51_101', 'name_ar': '51 — حتى 101', 'name_en': '51 — to 101', 'players': 2},
    {'id': 'c51_bo3', 'name_ar': '51 — أفضل من 3', 'name_en': '51 — best of 3', 'players': 2},
    {'id': 'kon_101', 'name_ar': 'كونكان — حتى 101', 'name_en': 'Konkan — to 101', 'players': 2},
    {'id': 'kon_bo3', 'name_ar': 'كونكان — أفضل من 3', 'name_en': 'Konkan — best of 3', 'players': 2},
  ]}),
];
