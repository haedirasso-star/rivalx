/// A game as the control panel describes it (names, images, match types, entries,
/// explanation). The built-in list is only used until the server's content arrives.
class GameInfo {
  GameInfo(this.raw);
  final Map<String, dynamic> raw;

  String get id => raw['id'] as String? ?? '';
  bool get enabled => raw['enabled'] != false;
  bool get isChallenge => (raw['type'] ?? 'challenge') == 'challenge';
  String get icon => raw['icon'] as String? ?? '';
  String get poster => raw['poster'] as String? ?? '';
  String get background => raw['banner'] as String? ?? '';

  String name(bool ar) => (ar ? raw['name_ar'] : raw['name_en']) as String? ?? id;
  String description(bool ar) => (ar ? raw['description_ar'] : raw['description_en']) as String? ?? '';
  List<String> steps(bool ar) => ((ar ? raw['steps_ar'] : raw['steps_en']) as List? ?? const []).whereType<String>().toList();

  List<int> get stakes {
    final list = (raw['stakes'] as List? ?? const []).whereType<num>().map((n) => n.toInt()).where((n) => n > 0).toList();
    return list.isEmpty ? const [50, 100, 250, 500, 1000] : list;
  }

  List<GameMode> get modes => (raw['modes'] as List? ?? const [])
      .whereType<Map>()
      .map((m) => GameMode(m.cast<String, dynamic>()))
      .toList();
}

class GameMode {
  GameMode(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['id'] as String? ?? '';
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
      'stakes': [50, 100, 250, 500, 1000],
    };

final builtinGames = [
  GameInfo(_builtin('pubgm', 'PUBG MOBILE', 'PUBG MOBILE')),
  GameInfo(_builtin('cs2', 'Counter-Strike 2', 'Counter-Strike 2')),
  GameInfo(_builtin('pool8', '8 Ball Pool', '8 Ball Pool')),
  GameInfo(_builtin('cards51', 'ورق 51', '51 Card')),
];
