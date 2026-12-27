// The server judges by its own clock while the players are away, tells each of them what came of
// their slip by its number, and shows the results with the winners.
import assert from 'node:assert';
import http from 'node:http';
import { rpc, call, player, treasurer, fund, ensureReserve, ok, passed, BASE } from './lib.mjs';

const now = () => Math.floor(Date.now() / 1000), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36), base = 500000000 + (Date.now() % 100000000);
const ids = [0, 1, 2, 3].map((x) => String(base + x)), names = ['Alpha Town', 'Bravo City', 'Cedar Rovers', 'Delta Wanderers'];
const kick = now() + 80;
const files = {
  '/matches.json': { matches: ids.map((id, i) => ({ id, lg: 1, ts: i === 3 ? kick + 7200 : kick, st: 'NS', h: { id: 41 + i, n: names[i], ar: 'أ' + i }, a: { id: 71 + i, n: names[i].split(' ')[0] + ' B', ar: 'ب' + i } })) },
  '/standings/1.json': { groups: [] }, '/live/live.json': { games: [] },
};
const feed = http.createServer((q, r) => { const f = files[q.url.startsWith('/espn/') ? q.url : q.url.split('?')[0]]; r.writeHead(f ? 200 : 404); r.end(f ? JSON.stringify(f) : ''); }).listen(8899);

const T = await treasurer(), P = [];
for (const k of 'abcd') P.push(await player(`rs${k}_${tag}@rivalx.test`, `rs${k}_${tag}`));
const [A, B, C, D] = P;
for (const p of P) await rpc(p, 'pred_home');
await rpc(T, 'admin_limits_set', { sport: 'football', every: false, exact: false, auto: false, budget: 100000000, cap: 1000000, review: 0, cut: 0 });

const pick = (n, pk = 'Home') => ({ match: ids[n], market: '1x2', pick: pk });
for (let i = 0; i < 70 && (await call(A, 'pred_quote', pick(0))).status !== 200; i++) await sleep(1000);
const price = async (n, pk) => (await rpc(A, 'pred_quote', pick(n, pk))).price;
const one = async (who, n, points, pk) => (await rpc(who, 'pred_place', { ...pick(n, pk), points, price: await price(n, pk) })).item;
const legs = [pick(0), pick(1)]; for (const l of legs) l.price = await price(ids.indexOf(l.match));
const won = await one(A, 0, 200), lost = await one(B, 0, 100, 'Away'), back = await one(B, 2, 50);
const mix = (await rpc(D, 'coupon_place', { rid: crypto.randomUUID(), points: 60, legs })).item;
await rpc(T, 'admin_limits_set', { sport: 'football', every: true });
const late = await one(C, 1, 70), no = await one(C, 3, 90), yes = await one(C, 3, 30);
await rpc(T, 'admin_bet_decide', { u: C.userId, id: no.id, ok: false, note: 'price' });
await rpc(T, 'admin_bet_decide', { u: C.userId, id: yes.id, ok: true });

const runners = [1, 2, 3, 4].map((n) => ({ n, h: 'Horse ' + n, j: 'J' + n, p: 0 }));
const race = (await rpc(T, 'admin_race_save', { name: 'Prix ' + tag, no: 4, track: 'Vincennes', ts: now() + 6, runners })).race;
const c1 = (await rpc(A, 'call_create', { race: race.id, horse: 2, kind: 'win', yes: true, price: 2, points: 100 })).call;
const took = (await rpc(B, 'call_take', { id: c1.id, points: 100 })).slip;
await rpc(D, 'call_create', { race: race.id, horse: 3, kind: 'win', yes: true, price: 2, points: 40 });
await sleep(7000);
await rpc(T, 'admin_race_result', { id: race.id, order: [2, 1, 3] });

// the number on the slip, as the app prints it
const no_ = (p) => String(p.at).slice(-10) + ([...p.id].reduce((a, x) => a + x.charCodeAt(0), 0) % 10);
const news = async (p) => (await rpc(p, 'my_news')).items;
const has = async (p, re, num, times = 1) => { const l = (await news(p)).filter((x) => re.test(x.title) && x.body.includes(num)); assert.strictEqual(l.length, times, `${re} ${num}: ` + JSON.stringify(await news(p))); return l[0]; };
assert((await has(A, /ربحت/, c1.no)).body.includes('190 نقطة'));
await has(B, /نتيجة/, took.no);
assert((await has(D, /رجعت/, '40 نقطة')).body.includes('لم يقبل أحد'));
ok('a race: the winner, the loser and the call nobody took each hear it, with the number');
assert((await has(C, /رجعت/, no_(no))).body.includes('تغيّر السعر'));
await has(C, /مقبولة/, no_(yes));
ok('a slip accepted or refused by the team is told too');

files[`/m/${ids[0]}.json`] = { st: 'post', detail: 'FT', score: [2, 1], ev: [{ t: 'goal', s: 'h', min: "9'" }, { t: 'goal', s: 'a', min: "50'" }, { t: 'goal', s: 'h', min: "88'" }] };
// this one the feed keeps from servers: its source answers instead
files[`/espn/summary?event=${ids[1]}`] = { header: { id: ids[1], competitions: [{ status: { type: { state: 'post', shortDetail: 'FT' } }, competitors: [{ id: '42', homeAway: 'home', score: '1' }, { id: '72', homeAway: 'away', score: '0' }] }] }, keyEvents: [{ type: { text: 'Goal - Header', type: 'goal---header' }, clock: { displayValue: "9'" }, team: { id: '42' }, participants: [{ athlete: { displayName: 'X' } }] }] };
files[`/m/${ids[2]}.json`] = { st: 'post', detail: 'Postponed', score: [0, 0], ev: [] };
// nobody opens the app: only the notices are looked at, and they judge nothing
const until = Date.now() + 330000;
while (Date.now() < until && !((await news(A)).some((x) => x.body.includes(no_(won))) && (await news(D)).some((x) => x.body.includes(no_(mix))))) await sleep(3000);
const w = await has(A, /ربحت/, no_(won));
assert(w.body.includes(won.pays.toLocaleString('en-US') + ' نقطة') && w.body.includes('2 - 1') && w.fresh, w.body);
await has(B, /نتيجة/, no_(lost));
await has(B, /رجعت/, no_(back));
await has(D, /ربحت/, no_(mix));
assert((await has(C, /رجعت/, no_(late))).body.includes('لم تُراجع'));
ok('judged by the clock alone while everybody is away, each told once');
const pa = (await rpc(A, 'pred_home')).points;
assert.strictEqual(pa, 1000 - 200 - 100 + 190 + won.pays);
await Promise.all([rpc(A, 'pred_home'), rpc(A, 'pred_home')]);
await has(A, /ربحت/, no_(won));
ok('paid once, and looking again does not tell it twice');

await sleep(1500);
const page = await rpc(A, 'results_home');
const g = page.football.find((x) => x.id === ids[0]);
assert.deepStrictEqual([g.score, g.slips, g.won, g.paid, g.top[0].name, g.top[0].no, g.top[0].me], ['2 - 1', 2, 1, won.pays, A.username, no_(won), true]);
const r = page.races.find((x) => x.id === race.id);
assert.deepStrictEqual([r.arr.map((x) => x.n), r.slips, r.won, r.top[0].name], [[2, 1, 3], 2, 1, A.username]);
assert(page.winners.some((x) => x.no === no_(mix) && x.kind === 'combo') && page.winners.some((x) => x.no === c1.no));
assert(!JSON.stringify(page).includes(A.userId), 'no account ids');
assert.notStrictEqual((await call(A, 'admin_results')).status, 200);
const ad = await rpc(T, 'admin_results', { now: true });
assert(ad.waiting >= 1 && ad.football.length >= 1);
ok('the page of results: the score or the arrival, how many won and who');

const n0 = await rpc(A, 'my_news');
assert(n0.unread >= 2);
assert.strictEqual((await rpc(A, 'my_news', { seen: true })).unread, 0);
await ensureReserve(T, 100000);
for (const p of [A, B]) await fund(T, p, 5000);
assert.strictEqual((await rpc(A, 'my_news')).unread, 1, 'dinars that arrive are in the list as well');
ok('the list of notices, and what is new in it');
await rpc(T, 'admin_limits_set', { sport: 'football', every: true, review: 10000, cut: 3, auto: true });
feed.close();
passed('results');
