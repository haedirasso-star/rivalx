// App content the owner edits from the dashboard: currency name, games, match modes,
// entry amounts, posters/banners/icons and home banners. The app reads it at start,
// so it changes without an app update.

var CONTENT_DEFAULT: { [k: string]: any } = {
  currency: { code: 'UT', name_ar: 'يو تي', name_en: 'UT' },
  feePercent: 10,
  banners: [],
  games: [
    { id: 'pubgm', name_ar: 'ببجي موبايل', name_en: 'PUBG Mobile', type: 'challenge', enabled: true, icon: '', poster: '', banner: '',
      modes: [{ id: 'tdm_1v1', name_ar: 'مواجهة 1 ضد 1', name_en: 'TDM 1v1', players: 2 }, { id: 'tdm_2v2', name_ar: 'فريق 2 ضد 2', name_en: 'TDM 2v2', players: 4 }, { id: 'tdm_4v4', name_ar: 'فريق 4 ضد 4', name_en: 'TDM 4v4', players: 8 }],
      stakes: [50, 100, 250, 500, 1000] },
    { id: 'efootball', name_ar: 'إي فوتبول', name_en: 'eFootball', type: 'challenge', enabled: true, icon: '', poster: '', banner: '',
      modes: [{ id: 'friendly_1v1', name_ar: 'مباراة 1 ضد 1', name_en: 'Match 1v1', players: 2 }], stakes: [50, 100, 250, 500, 1000] },
    { id: 'freefire', name_ar: 'فري فاير', name_en: 'Free Fire', type: 'challenge', enabled: true, icon: '', poster: '', banner: '',
      modes: [{ id: 'cs_1v1', name_ar: 'كلاش سكواد 1 ضد 1', name_en: 'Clash Squad 1v1', players: 2 }, { id: 'cs_4v4', name_ar: 'كلاش سكواد 4 ضد 4', name_en: 'Clash Squad 4v4', players: 8 }],
      stakes: [50, 100, 250, 500, 1000] },
    { id: 'ludo', name_ar: 'لودو', name_en: 'Ludo', type: 'realtime', enabled: true, icon: '', poster: '', banner: '',
      modes: [{ id: 'classic_1v1', name_ar: 'كلاسيك 1 ضد 1', name_en: 'Classic 1v1', players: 2 }], stakes: [0, 50, 100, 250, 500, 1000] },
    { id: 'domino', name_ar: 'دومينو', name_en: 'Domino', type: 'realtime', enabled: false, icon: '', poster: '', banner: '', modes: [], stakes: [] },
    { id: 'cards', name_ar: 'ورق', name_en: 'Cards', type: 'realtime', enabled: false, icon: '', poster: '', banner: '', modes: [], stakes: [] },
  ],
};

function ctLoad(nk: nkruntime.Nakama): { value: { [k: string]: any }; version: string } {
  var objs = nk.storageRead([{ collection: 'content', key: 'app', userId: RX.SYSTEM_USER }]);
  if (objs.length > 0) return { value: objs[0].value, version: objs[0].version };
  return { value: CONTENT_DEFAULT, version: '*' };
}

function ctHttpsOrEmpty(v: any): boolean {
  var s = String(v || '');
  return s === '' || (s.indexOf('https://') === 0 && s.length <= 500);
}

// Light validation so a typo in the dashboard cannot break the app.
function ctValidate(c: { [k: string]: any }): void {
  if (!c || typeof c !== 'object') throw rxError(ERR.INVALID, 'content must be an object');
  if (!c.currency || !/^[A-Z]{2,5}$/.test(String(c.currency.code || ''))) throw rxError(ERR.INVALID, 'currency code: 2-5 capital letters, e.g. UT');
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
    var stakes = g.stakes || [];
    for (var s = 0; s < stakes.length; s++) if (!rxStakeAllowed(Number(stakes[s]))) throw rxError(ERR.INVALID, 'game ' + g.id + ': entry ' + stakes[s] + ' is not allowed');
  }
  var banners = c.banners || [];
  for (var b = 0; b < banners.length; b++) if (!ctHttpsOrEmpty(banners[b].image)) throw rxError(ERR.INVALID, 'banner images must be https links');
}

function rpcContentGet(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  rxRequireUser(ctx);
  var c = ctLoad(nk);
  return JSON.stringify({ content: c.value, version: c.version });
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
