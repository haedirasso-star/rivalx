// App content the owner edits from the dashboard: currency name, games, match modes,
// entry amounts, posters/banners/icons and home banners. The app reads it at start,
// so it changes without an app update.

// Images live on the RivalX website (GitHub Pages, folder site/content). The dashboard can
// point any image to another https address.
var CT_BASE = 'https://totv.online/content/';
var CT_OLD = 'https://haedirasso-star.github.io/rivalx/content/'; // saved content may still name it
var CT_IMG = CT_BASE + 'games/';
var CT_AVATARS = ['fox', 'cat', 'bear', 'panda', 'robot', 'alien', 'ninja', 'astronaut', 'owl', 'tiger', 'frog', 'penguin'];

var CT_LAUNCH: { [id: string]: string[] } = {
  pubgm: ['com.tencent.ig', 'https://play.google.com/store/apps/details?id=com.tencent.ig'],
  efootball: ['jp.konami.pesam', 'https://play.google.com/store/apps/details?id=jp.konami.pesam'],
};

function ctGame(id: string, name_ar: string, name_en: string, modes: any[], description_ar: string, description_en: string, steps_ar: string[], steps_en: string[]): { [k: string]: any } {
  return {
    id: id, name_ar: name_ar, name_en: name_en, type: 'challenge', enabled: true,
    icon: CT_IMG + id + '/icon.png', poster: CT_IMG + id + '/poster.jpg', banner: CT_IMG + id + '/background.jpg',
    modes: modes, stakes: [50, 100, 250, 500, 1000],
    description_ar: description_ar, description_en: description_en, steps_ar: steps_ar, steps_en: steps_en,
    video: id === 'efootball' ? CT_IMG + id + '/video.mp4' : '', gallery: [],
    android_package: CT_LAUNCH[id] ? CT_LAUNCH[id][0] : '', store_url: CT_LAUNCH[id] ? CT_LAUNCH[id][1] : '',
  };
}
function ctMode(id: string, name_ar: string, name_en: string, players: number): { [k: string]: any } {
  return { id: id, name_ar: name_ar, name_en: name_en, players: players };
}

// The last steps are the same for every game: how the result is settled.
var CT_END_AR = [
  'خذ لقطة شاشة لنتيجة المباراة النهائية قبل الخروج.',
  'الخاسر يضغط "أطلق المبلغ للفائز" فتنتقل الجائزة فوراً. إذا اختلفتما، ارفع لقطة الشاشة وسيحكم فريق RivalX بالأدلة وبالمحادثة.',
];
var CT_END_EN = [
  'Take a screenshot of the final result before you leave the match.',
  'The loser taps "Release the money to the winner" and the prize moves at once. If you disagree, upload your screenshot and a RivalX referee decides from the evidence and the chat.',
];
var CT_START_AR = 'اختر نوع المباراة ومبلغ الدخول. يُحجز مبلغك فوراً عند المنصة ولا يستطيع أحد لمسه حتى تنتهي المباراة.';
var CT_START_EN = 'Pick the match type and the entry. Your entry is locked by the platform at once; nobody can touch it until the match ends.';
var CT_MATCH_AR = 'عندما يقبل خصم التحدي يُحجز مبلغه أيضاً وتُفتح المحادثة بينكما.';
var CT_MATCH_EN = 'When an opponent accepts, their entry is locked too and a chat opens between you.';

var CONTENT_DEFAULT: { [k: string]: any } = {
  currency: { code: 'IQD', name_ar: 'دينار', name_en: 'IQD' },
  feePercent: 5,
  // Player pictures: drawn characters only (no personal photos).
  avatars: CT_AVATARS.map(function (id) {
    return { id: id, image: CT_BASE + 'avatars/' + id + '.png' };
  }),
  banners: [
    { image: CT_IMG + 'pubgm/background.jpg', title_ar: 'تحدَّ أي لاعب في العالم', title_en: 'Challenge anyone, anywhere', link: 'game:pubgm' },
    { image: CT_IMG + 'efootball/background.jpg', title_ar: 'eFootball: تحدَّ خصمك على الملعب', title_en: 'eFootball: beat your rival on the pitch', link: 'game:efootball' },
  ],
  games: [
    {
      id: 'domino', name_ar: 'دومينو', name_en: 'Domino', type: 'realtime', enabled: true,
      icon: CT_IMG + 'domino/icon.png', poster: CT_IMG + 'domino/poster.jpg', banner: CT_IMG + 'domino/background.jpg',
      modes: [ctMode('round_1', 'جولة سريعة', 'Quick round', 2), ctMode('to_101', 'مباراة إلى 101', 'Game to 101', 2), ctMode('bo3_101', 'أفضل من 3 (101)', 'Best of 3 (101)', 2)],
      stakes: [50, 100, 250, 500, 1000],
      description_ar: 'دومينو داخل RivalX: الخادم يخلط ويوزّع ويتحقق من كل حجر، فلا غش ولا تقارير ولا انتظار حكم. العب مجاناً ضد الكمبيوتر، أو تحدَّ لاعباً حقيقياً على dinars.',
      description_en: 'Dominoes inside RivalX: the server shuffles, deals and checks every tile, so there is no cheating, no reports and no waiting for a referee. Play the computer for free, or challenge a real player for dinars.',
      steps_ar: [
        'اختر نوع المباراة ومبلغ الدخول، واضغط "ابدأ تحدياً". يُحجز مبلغك فوراً عند المنصة.',
        'نبحث لك عن خصم بنفس النوع والمبلغ، وعند وجوده تبدأ المباراة مباشرة.',
        'لكل لاعب 7 أحجار. العب حجراً يطابق أحد طرفي الخط؛ إن لم يكن معك سحبت من الكومة.',
        'لديك 20 ثانية لكل دور. من ينهي أحجاره أولاً يأخذ نقاط ما بقي مع خصمه.',
        'عند نهاية المباراة تنتقل الجائزة إلى الفائز تلقائياً. إذا انقطع اتصالك تتوقف اللعبة وتنتظرك حتى 3 دقائق.',
      ],
      steps_en: [
        'Pick the match type and the entry, then tap "Start challenge". Your entry is locked by the platform at once.',
        'We find an opponent on the same type and entry, and the match starts right away.',
        'Each player gets 7 tiles. Play a tile that matches either end of the line; with no match you draw from the boneyard.',
        'You have 20 seconds a turn. Whoever empties their hand first scores the pips left in the other hand.',
        'When the match ends the prize goes to the winner automatically. If your connection drops the game stops and waits for you, up to 3 minutes.',
      ],
    },
    {
      id: 'tawla', name_ar: 'طاولي', name_en: 'Tawla', type: 'realtime', enabled: true,
      icon: CT_IMG + 'tawla/icon.png', poster: CT_IMG + 'tawla/poster.jpg', banner: CT_IMG + 'tawla/background.jpg',
      modes: [ctMode('single', 'مباراة واحدة', 'One game', 2), ctMode('bo3_2', 'أفضل من 3', 'Best of 3', 2)],
      stakes: [50, 100, 250, 500, 1000],
      description_ar: 'الطاولي داخل RivalX: الخادم يرمي الزهر ويتحقق من كل حركة، فلا غش ولا حكم. العب مجاناً ضد الكمبيوتر، أو تحدَّ لاعباً حقيقياً على dinars. المارس يُحسب فوزين.',
      description_en: 'Tawla inside RivalX: the server rolls the dice and checks every move, so there is no cheating and no referee. Play the computer for free, or challenge a real player for dinars. A mars counts double.',
      steps_ar: [
        'اختر نوع المباراة ومبلغ الدخول، واضغط "ابدأ تحدياً". يُحجز مبلغك فوراً عند المنصة.',
        'نبحث لك عن خصم، وعند وجوده تبدأ المباراة مباشرة.',
        'ارمِ الزهر، ثم اضغط على حجرك واختر مكانه، أو اسحبه بإصبعك. يجب أن تستعمل أكبر عدد ممكن من الزهر.',
        'لديك 30 ثانية لكل دور. من يُخرج أحجاره الـ15 أولاً يفوز؛ وإذا لم يُخرج الخاسر أي حجر فهي "مارس" وتُحسب فوزين.',
        'عند نهاية المباراة تنتقل الجائزة إلى الفائز تلقائياً. إذا انقطع اتصالك تتوقف اللعبة وتنتظرك حتى 3 دقائق.',
      ],
      steps_en: [
        'Pick the match type and the entry, then tap "Start challenge". Your entry is locked by the platform at once.',
        'We find an opponent and the match starts right away.',
        'Roll the dice, then tap a checker and its new place, or drag it. You must use as many dice as you can.',
        'You have 30 seconds a turn. The first to bear off all 15 wins; if the loser bore off none it is a mars and counts double.',
        'When the match ends the prize goes to the winner automatically. If your connection drops the game stops and waits for you, up to 3 minutes.',
      ],
    },
    {
      id: 'discs3', name_ar: 'النرد', name_en: 'Dice', type: 'realtime', enabled: true,
      icon: CT_IMG + 'discs3/icon.png', poster: CT_IMG + 'discs3/poster.jpg', banner: CT_IMG + 'discs3/background.jpg',
      modes: [ctMode('single', 'جولة واحدة', 'One round', 2), ctMode('bo3_2', 'أفضل من 3', 'Best of 3', 2)],
      stakes: [50, 100, 250, 500, 1000],
      description_ar: 'لعبة زار عراقية على طاولة خشب طويلة بينك وبين خصمك: ثلاثة أقراص في الوسط، ترمي الزار من الكوب وكل رمية قد تسحب لك قرصاً أو تعطيه لخصمك. من يجمع الأقراص الثلاثة يربح.',
      description_en: 'An Iraqi dice game across a long wooden table: three discs in the middle, you throw the dice from the cup and every throw can pull a disc to you or give one away. Hold all three to win.',
      steps_ar: [
        'ترمي أنت ثم خصمك بالتناوب، رمية واحدة لكل دور.',
        'دبل 3 أو دبل 5 أو دبل 6: تأخذ قرصين. 5 و6: تأخذ قرصاً واحداً.',
        'دبل 1 أو دبل 2 أو دبل 4: ناقص قرصين لك. 1 و2: ناقص قرص واحد. أي رمية أخرى لا شيء.',
        'الأقراص تؤخذ من الوسط أولاً ثم من الخصم. من تصبح الأقراص الثلاثة بجانبه يربح الجولة.',
      ],
      steps_en: [
        'You and your opponent take turns, one throw each.',
        'Double 3, double 5 or double 6: take two discs. 5 and 6: take one disc.',
        'Double 1, double 2 or double 4: minus two discs. 1 and 2: minus one. Any other throw does nothing.',
        'Discs come from the middle first, then from the opponent. Whoever holds all three wins the round.',
      ],
    },
    ctGame('pubgm', 'PUBG MOBILE', 'PUBG MOBILE',
      [ctMode('tdm_1v1', 'مستودع 1 ضد 1', 'TDM 1v1', 2), ctMode('tdm_2v2', 'فريق 2 ضد 2', 'TDM 2v2', 4), ctMode('tdm_4v4', 'فريق 4 ضد 4', 'TDM 4v4', 8)],
      'واجه لاعباً حقيقياً في PUBG MOBILE على مبلغ تحدده أنت. المباراة تُلعب داخل اللعبة، و RivalX تحجز المبلغ وتحكم بالنتيجة.',
      'Face a real player in PUBG Mobile for an entry you choose. You play inside PUBG; RivalX locks the entry and settles the result.',
      [CT_START_AR, CT_MATCH_AR, 'أضف خصمك صديقاً في ببجي بالـ ID الظاهر في التحدي، ثم أنشئ غرفة خاصة وأرسل رقمها وكلمة سرها في المحادثة.', 'العبا وضع المستودع (TDM) بنفس عدد اللاعبين المختار.'].concat(CT_END_AR),
      [CT_START_EN, CT_MATCH_EN, 'Add your opponent in PUBG with the ID shown in the challenge, then create a private room and share its number and password in the chat.', 'Play Team Deathmatch with the player count you chose.'].concat(CT_END_EN)),
    ctGame('cs2', 'Counter-Strike 2', 'Counter-Strike 2',
      [ctMode('duel_1v1', 'مواجهة 1 ضد 1', 'Duel 1v1', 2), ctMode('wingman_2v2', 'وينغمان 2 ضد 2', 'Wingman 2v2', 4), ctMode('comp_5v5', 'تنافسي 5 ضد 5', 'Competitive 5v5', 10)],
      'تحدَّ لاعباً أو فريقاً في Counter-Strike 2 (الجيل الجديد من CS:GO) على الكمبيوتر. الأفضل يأخذ الجائزة.',
      'Challenge a player or a team in Counter-Strike 2 (the successor of CS:GO) on PC. The better side takes the prize.',
      [CT_START_AR, CT_MATCH_AR, 'أضف خصمك في Steam بكود الصديق الظاهر في التحدي، وأنشئ لوبي خاصاً (Private Lobby) وادعه.', 'اتفقا في المحادثة على الخريطة وعدد الجولات قبل البدء.'].concat(CT_END_AR),
      [CT_START_EN, CT_MATCH_EN, 'Add your opponent on Steam with the friend code shown in the challenge, create a private lobby and invite them.', 'Agree on the map and number of rounds in the chat before you start.'].concat(CT_END_EN)),
    ctGame('efootball', 'بيس موبايل eFootball', 'eFootball',
      [ctMode('friendly_1v1', 'مباراة ودية 1 ضد 1', 'Friendly match 1v1', 2), ctMode('best_of_3', 'أفضل من 3', 'Best of 3', 2)],
      'تحدَّ لاعباً حقيقياً في eFootball (بيس موبايل) على مبلغ تحدده أنت. المباراة تُلعب داخل اللعبة، و RivalX تحجز المبلغ وتحكم بالنتيجة.',
      'Challenge a real player in eFootball for an entry you choose. You play inside the game; RivalX locks the entry and settles the result.',
      [CT_START_AR, CT_MATCH_AR, 'أضف خصمك صديقاً في eFootball بالـ ID الظاهر في التحدي، ثم ادعه إلى "مباراة ودية" من قائمة الأصدقاء.', 'في وضع "أفضل من 3" من يفوز بمباراتين أولاً هو الفائز. التعادل يُلعب بعده أشواط إضافية وركلات ترجيح.'].concat(CT_END_AR),
      [CT_START_EN, CT_MATCH_EN, 'Add your opponent in eFootball with the ID shown in the challenge, then invite them to a "Friend Match".', 'In Best of 3, the first to win two matches wins. A draw goes to extra time and penalties.'].concat(CT_END_EN)),
    {
      id: 'cards51', name_ar: 'ورق 51', name_en: '51 Card', type: 'realtime', enabled: true,
      icon: CT_IMG + 'cards51/icon.png', poster: CT_IMG + 'cards51/poster.jpg', banner: CT_IMG + 'cards51/background.jpg',
      modes: [
        ctMode('c51_101', '51 — حتى 101', '51 — to 101', 2),
        ctMode('c51_bo3', '51 — أفضل من 3', '51 — best of 3', 2),
        ctMode('kon_101', 'كونكان — حتى 101', 'Konkan — to 101', 2),
        ctMode('kon_bo3', 'كونكان — أفضل من 3', 'Konkan — best of 3', 2),
      ],
      stakes: [50, 100, 250, 500, 1000],
      description_ar: 'لعبتا الورق الأشهر في العراق داخل RivalX: 51 وكونكان (14 ورقة). الخادم يخلط ويوزّع ويخفي ورقك عن خصمك ويتحقق من كل حركة. من يصل إلى 101 نقطة يخسر الجولة الكبرى.',
      description_en: 'The two favourite card games of Iraq inside RivalX: 51 and Konkan (14 cards). The server shuffles, deals, hides your hand from your opponent and checks every move. Whoever reaches 101 points loses the game.',
      steps_ar: [
        'اختر اللعبة (51 أو كونكان) ونوع المباراة ومبلغ الدخول. يُحجز مبلغك فوراً عند المنصة.',
        'لكل لاعب 14 ورقة ومن يبدأ يأخذ 15 ويرمي أولاً. في كل دور: اسحب من الكومة أو خذ آخر ورقة مرمية، ثم ارمِ ورقة.',
        '51: أول نزول يجب أن يساوي 51 نقطة أو أكثر (سيري أو تريات). بعد النزول تستطيع الإضافة على أي نزول وتبديل الجوكر بالورقة الحقيقية. الورقة المرمية تؤخذ فقط لتنزل بها فوراً.',
        'كونكان: لا نزول أثناء اللعب؛ عندما تصبح أوراقك الـ14 كلها سيري وتريات ارمِ الورقة الأخيرة وأعلن "كونكان".',
        'الخاسر في كل جولة يُحسب عليه ما بقي في يده (في 51: 100 إذا لم ينزل، والضعف إذا نزّل الفائز كل ورقه مرة واحدة). من يصل إلى 101 يخسر، والجائزة تنتقل للفائز تلقائياً.',
      ],
      steps_en: [
        'Pick the game (51 or Konkan), the match type and the entry. Your entry is locked by the platform at once.',
        'Each player gets 14 cards; the starter gets 15 and discards first. Each turn: draw from the stock or take the last discard, then discard one card.',
        '51: your first lay-down must be worth 51 points or more (runs or sets). After that you may add to any meld and swap a joker for its real card. The discard may only be taken to lay it down at once.',
        'Konkan: nothing is laid down during play; when all 14 of your cards form runs and sets, discard the last one and declare.',
        'Each round the loser counts what is left in hand (in 51: 100 if never opened, doubled if the winner laid out the whole hand at once). Reaching 101 loses; the prize goes to the winner automatically.',
      ],
    },
  ],
};

// In-app games the server can referee itself.
var CT_ENGINES = ['domino', 'tawla', 'cards51', 'discs3'];

// Rounds or points a match of this mode is played to (domino): round_1 = one round, to_101 = 101 points.
function ctTarget(modeId: string): number {
  var m = /^(?:to|bo3)_(\d{1,3})$/.exec(String(modeId || ''));
  return m ? parseInt(m[1], 10) : 1;
}

// Games needed to win: bo3_* = best of three (first to two).
function ctNeed(modeId: string): number {
  return /(^|_)bo3(_|$)/.test(String(modeId || '')) ? 2 : 1;
}

// The game, mode and entry a player picked must exist and be switched on.
function ctCheckChallenge(nk: nkruntime.Nakama, gameId: string, modeId: string, stake: number): { [k: string]: any } {
  var games = ctLoad(nk).value.games || [];
  for (var i = 0; i < games.length; i++) {
    var g = games[i];
    if (g.id !== gameId) continue;
    if (!g.enabled) break;
    // practice-only games are never challenges (the dice game is played for dinars too, person vs person)
    if (g.practice_only && (stake !== 0 || rxIndexOf(CT_ENGINES, g.id) === -1)) throw rxError(ERR.INVALID, 'free_only');
    if (g.type !== 'challenge' && !(g.type === 'realtime' && rxIndexOf(CT_ENGINES, g.id) !== -1)) break;
    // the game's amounts are suggestions; the player types any whole amount unless the game fixes them
    // 0 = a free game (no dinars), allowed for the games the server plays
    if (stake !== 0 && g.fixedStakes && g.stakes && g.stakes.length && rxIndexOf(g.stakes, stake) === -1) throw rxError(ERR.INVALID, 'stake not allowed');
    if (stake < RX.STAKE_MIN && !(stake === 0 && g.type === 'realtime')) throw rxError(ERR.INVALID, 'stake not allowed');
    if (stake !== 0 && stake < ctMinStake(g)) throw rxError(ERR.INVALID, 'min_stake:' + ctMinStake(g));
    var modes = g.modes || [];
    if (!modeId) return { game: g, mode: modes.length ? modes[0] : null };
    for (var m = 0; m < modes.length; m++) if (modes[m].id === modeId) return { game: g, mode: modes[m] };
    throw rxError(ERR.INVALID, 'unknown match type');
  }
  throw rxError(ERR.INVALID, 'game not available for challenges');
}

function rxMergeOn(def: { [k: string]: any }, enabled: boolean): { [k: string]: any } {
  var out: { [k: string]: any } = {};
  for (var k in def) out[k] = def[k];
  out.enabled = enabled;
  return out;
}

function ctLoad(nk: nkruntime.Nakama): { value: { [k: string]: any }; version: string } {
  var objs = nk.storageRead([{ collection: 'content', key: 'app', userId: RX.SYSTEM_USER }]);
  if (objs.length > 0) {
    var v = objs[0].value;
    if (!v.avatars || !v.avatars.length) v.avatars = CONTENT_DEFAULT.avatars; // saved before avatars existed
    // a game added in a server update (e.g. domino) shows up even in content saved before it
    var games: any[] = [];
    // 8 Ball Pool was replaced by eFootball
    for (var g0 = 0; g0 < (v.games || []).length; g0++) if (v.games[g0].id !== 'pool8') games.push(v.games[g0]);
    if (v.banners) {
      var keep: any[] = [];
      for (var b0 = 0; b0 < v.banners.length; b0++) if (String(v.banners[b0].link || '') !== 'game:pool8') keep.push(v.banners[b0]);
      v.banners = keep;
    }
    for (var d = 0; d < CONTENT_DEFAULT.games.length; d++) {
      var def = CONTENT_DEFAULT.games[d];
      if (rxIndexOf(CT_ENGINES, def.id) === -1 && def.id !== 'discs3' && def.id !== 'efootball') continue;
      var have = false;
      for (var h = 0; h < games.length; h++) {
        if (games[h].id !== def.id) continue;
        have = true;
        // the game became playable inside the app: take the new definition, keep on/off
        if (games[h].type !== 'realtime' && def.type === 'realtime') games[h] = rxMergeOn(def, games[h].enabled !== false);
        // the dice game was free only when it was saved: it is played for dinars now
        if (def.id === 'discs3' && games[h].practice_only) {
          delete games[h].practice_only;
          if (!games[h].stakes || games[h].stakes.length < 2) games[h].stakes = def.stakes;
        }
      }
      if (!have) {
        if (def.type === 'realtime') games.unshift(def);
        else games.push(def);
      }
    }
    for (var fx = 0; fx < games.length; fx++) ctFixStakes(games[fx]);
    v.games = games;
    return { value: v, version: objs[0].version };
  }
  return { value: CONTENT_DEFAULT, version: '*' };
}

// The lowest entry of a game in dinars: its own min_stake (set in the dashboard), or the house rule.
function ctMinStake(g: { [k: string]: any }): number {
  var m = Math.floor(Number(g.min_stake));
  if (m >= 1) return m;
  return g.id === 'discs3' ? RX.GAME_MIN_DICE : RX.GAME_MIN;
}

// Writes the lowest entry on the game and drops quick amounts under it.
function ctFixStakes(g: { [k: string]: any }): void {
  var min = ctMinStake(g);
  g.min_stake = min;
  if (g.fixedStakes) return;
  var keep: number[] = [];
  var list = g.stakes || [];
  for (var i = 0; i < list.length; i++) if (Number(list[i]) >= min) keep.push(Number(list[i]));
  g.stakes = keep.length >= 3 ? keep : [min, min * 2, min * 5, min * 10, min * 20];
}
for (var ctI = 0; ctI < CONTENT_DEFAULT.games.length; ctI++) ctFixStakes(CONTENT_DEFAULT.games[ctI]);

function ctHttpsOrEmpty(v: any): boolean {
  var s = String(v || '');
  return s === '' || (s.indexOf('https://') === 0 && s.length <= 500);
}

// Light validation so a typo in the dashboard cannot break the app.
function ctValidate(c: { [k: string]: any }): void {
  if (!c || typeof c !== 'object') throw rxError(ERR.INVALID, 'content must be an object');
  if (!c.currency || !/^[A-Z]{2,5}$/.test(String(c.currency.code || ''))) throw rxError(ERR.INVALID, 'currency code: 2-5 capital letters, e.g. dinars');
  var games = c.games;
  if (!games || !games.length) throw rxError(ERR.INVALID, 'at least one game is required');
  var ids: string[] = [];
  for (var i = 0; i < games.length; i++) {
    var g = games[i];
    if (!/^[a-z0-9_]{2,24}$/.test(String(g.id || ''))) throw rxError(ERR.INVALID, 'game id: lowercase letters, digits, _');
    if (rxIndexOf(ids, g.id) !== -1) throw rxError(ERR.INVALID, 'duplicate game id ' + g.id);
    ids.push(g.id);
    if (!g.name_ar || !g.name_en) throw rxError(ERR.INVALID, 'game ' + g.id + ': Arabic and English names are required');
    if (g.type !== 'challenge' && g.type !== 'realtime') throw rxError(ERR.INVALID, 'game ' + g.id + ': type must be challenge or realtime');
    if (!ctHttpsOrEmpty(g.icon) || !ctHttpsOrEmpty(g.poster) || !ctHttpsOrEmpty(g.banner)) throw rxError(ERR.INVALID, 'game ' + g.id + ': images must be https links');
    if (String(g.description_ar || '').length > 600 || String(g.description_en || '').length > 600) throw rxError(ERR.INVALID, 'game ' + g.id + ': description is too long (600 max)');
    var steps = (g.steps_ar || []).concat(g.steps_en || []);
    if (steps.length > 24) throw rxError(ERR.INVALID, 'game ' + g.id + ': too many steps');
    for (var st = 0; st < steps.length; st++) if (typeof steps[st] !== 'string' || steps[st].length > 400) throw rxError(ERR.INVALID, 'game ' + g.id + ': each step is text up to 400 letters');
    // media: a promo video, a photo gallery (e.g. the maps), and how to open the game itself
    if (!ctHttpsOrEmpty(g.video)) throw rxError(ERR.INVALID, 'game ' + g.id + ': the video must be an https link');
    var gal = g.gallery || [];
    if (gal.length > 30) throw rxError(ERR.INVALID, 'game ' + g.id + ': 30 gallery pictures at most');
    for (var gi = 0; gi < gal.length; gi++) {
      if (!gal[gi] || !ctHttpsOrEmpty(gal[gi].url) || !gal[gi].url) throw rxError(ERR.INVALID, 'game ' + g.id + ': gallery pictures must be https links');
      if (String(gal[gi].caption_ar || '').length > 120 || String(gal[gi].caption_en || '').length > 120) throw rxError(ERR.INVALID, 'game ' + g.id + ': captions up to 120 letters');
    }
    if (g.android_package && !/^[a-zA-Z0-9_.]{3,120}$/.test(String(g.android_package))) throw rxError(ERR.INVALID, 'game ' + g.id + ': android package looks wrong');
    if (!ctHttpsOrEmpty(g.store_url)) throw rxError(ERR.INVALID, 'game ' + g.id + ': store link must be https');
    if (g.min_stake !== undefined && g.min_stake !== '' && !(Number(g.min_stake) >= 1 && Number(g.min_stake) <= RX.STAKE_MAX)) throw rxError(ERR.INVALID, 'game ' + g.id + ': the lowest entry must be 1 or more');
    var stakes = g.stakes || [];
    for (var s = 0; s < stakes.length; s++) if (!rxStakeAllowed(Number(stakes[s]))) throw rxError(ERR.INVALID, 'game ' + g.id + ': entry ' + stakes[s] + ' is not allowed');
  }
  var avatars = c.avatars || [];
  for (var av = 0; av < avatars.length; av++) {
    if (!/^[a-z0-9_]{2,24}$/.test(String(avatars[av].id || '')) || !ctHttpsOrEmpty(avatars[av].image)) throw rxError(ERR.INVALID, 'avatars: id (lowercase) and an https image each');
  }
  var banners = c.banners || [];
  for (var b = 0; b < banners.length; b++) {
    if (!ctHttpsOrEmpty(banners[b].image) || !ctHttpsOrEmpty(banners[b].video)) throw rxError(ERR.INVALID, 'banner images and videos must be https links');
  }
}

function rpcContentGet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  var c = ctLoad(nk);
  var out = JSON.stringify({ content: c.value, version: c.version }).split(CT_OLD).join(CT_BASE);
  // A test server can serve the built-in images itself (RIVALX_CONTENT_BASE=https://.../content/).
  var base = (ctx.env && ctx.env['RIVALX_CONTENT_BASE']) || '';
  if (c.version === '*' && base.indexOf('https://') === 0) out = out.split(CT_BASE).join(base);
  return out;
}

function rpcContentSet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireRole(ctx, nk, 'content');
  var req = rxParse(payload);
  var content = req.content;
  ctValidate(content);
  var cur = ctLoad(nk);
  if (req.version && cur.version !== '*' && req.version !== cur.version) throw rxError(ERR.ABORTED, 'content changed since you opened it; reload');
  var acks = nk.storageWrite([{ collection: 'content', key: 'app', userId: RX.SYSTEM_USER, value: content, version: cur.version, permissionRead: 0, permissionWrite: 0 }]);
  // Keep the previous version so a mistake can be undone.
  nk.storageWrite([{ collection: 'content_history', key: String(9999999999999 - Date.now()), userId: RX.SYSTEM_USER, value: cur.value, permissionRead: 0, permissionWrite: 0 }]);
  adAudit(nk, ctx, 'content', { note: 'content updated (' + content.games.length + ' games)' });
  return JSON.stringify({ version: acks[0].version });
}
