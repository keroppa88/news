const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./select.js');

const pick = (i, o = {}) => ({ title: `${i}番`, media: 'x', date: '20261229', event: `e${i}`, keywords: [], area: 'その他', genre: '国際', score: 9, tags: [], ...o });

test('抽出前の素材から見出し・媒体・日付を読み取る', () => {
  const raw = '●●ロイター●●\n"米のキューバ攻撃、ＥＵやカナダが懸念表明（12/28 02:33）"\n●●BBC●●\n"Cuba cuts diplomatic ties with United States"\n"9 時間前"\n"Sign up for The Essential List today please"\n●●2ch●●\n"速報キューバ外相が断絶を発表, 米国と ★2"';
  assert.deepEqual(S.parseRaw(raw, '20261229'), [
    { title: '米のキューバ攻撃、ＥＵやカナダが懸念表明', media: 'ロイター', date: '20261228' },
    { title: 'Cuba cuts diplomatic ties with United States', media: 'BBC', date: '20261228' },
    { title: 'キューバ外相が断絶を発表、 米国と', media: '2ch', date: '20261229' },
  ]);
  assert.deepEqual(S.parseRaw('●●ヤフー●●\n,BBC,#N/A,yahooスポーツ2,村上宗隆が球団新記録の本塁打', '20261229').map(h => h.title), ['村上宗隆が球団新記録の本塁打']);
  assert.equal(S.parseRaw('●●ロイター●●\n"大みそかの出来事が起きました（12/31 10:00）"', '20270101')[0].date, '20261231');
});

test('株・為替は大きな動きだけ通す', () => {
  for (const t of ['ドル162円後半へ一段高、地政学リスクへの初期反応か', 'NY株反落、174ドル安', '米株先物が下落', '円下落 一時1ドル162円台後半に', '日経平均は4日続伸し終値ベースの最高値', '展望2027：ドル／円は168円予想も']) assert.equal(S.usable({ title: t }), false, t);
  for (const t of ['円安39年ぶり163円台、中東混迷でドル買い強まる', '米ナスダック一時5%急落、ハイテク株総崩れ', '米軍がキューバ攻撃', '高市首相、米のキューバ攻撃「情報収集中」']) assert.equal(S.usable({ title: t }), true, t);
});

test('数字：3％・3円以上で行を作る', () => {
  const m = { nikkei: { value: 57000, percent: -4.1, date: '2026/12/29' }, dow: { value: 1, percent: -0.1, date: '2026/12/29' }, usdjpy: { value: 158, date: '2026/12/30 07:29' } };
  const rows = S.marketRows(m, { usdjpy: { value: 162.5, date: '2026/12/29 07:29' } });
  assert.deepEqual(rows.map(r => r.title), ['日経平均が1日で4.1％下落', 'ドル円が162.5円から158円へ、4.5円の円高']);
  assert.equal(S.marketRows(m, {}).length, 1);
});

test('最大15件、同じキーワードは5件まで、国内3・芸能スポーツ2を確保', () => {
  const picks = [
    ...Array.from({ length: 12 }, (_, i) => pick(i, { title: `キューバ${i}`, keywords: ['キューバ'], score: 10 })),
    ...Array.from({ length: 12 }, (_, i) => pick(100 + i, { score: 8, genre: ['政治', '金融', '科学・技術', '経済・企業'][i % 4] })),
    ...Array.from({ length: 4 }, (_, i) => pick(200 + i, { area: '日本', genre: '社会・事件・事故', score: 2 })),
    ...Array.from({ length: 4 }, (_, i) => pick(300 + i, { area: '日本', genre: 'スポーツ', score: 1 })),
  ];
  const out = S.choose(picks);
  assert.equal(out.length, 15);
  assert.equal(out.filter(p => p.title.includes('キューバ')).length, 5);
  assert.ok(out.filter(S.isDomestic).length >= 3);
  assert.ok(out.filter(S.isEnter).length >= 2);
  assert.deepEqual(S.shortage(out), []);
});

test('点数が低い日は10件で止め、同じ出来事は1件にする', () => {
  const low = Array.from({ length: 20 }, (_, i) => pick(i, { score: 5, area: i < 5 ? '日本' : 'その他', genre: ['社会・事件・事故', '政治', '国際', '芸能'][i % 4] }));
  assert.equal(S.choose(low).length, 10);
  assert.equal(S.choose([pick(1), pick(2, { event: 'e1' })]).length, 1);
});

test('CSVは半角カンマや改行で崩れない', () => {
  assert.equal(S.toCsvLine({ ...pick(1), title: 'a,b\nc', tags: ['日本'] }), '20261229,a、b c,,日付は報道日。出典：x,日本,news由来');
});

test('同じ分類は5件まで。点数が足りる分類は1件拾い、低い分類は無理に入れない', () => {
  const picks = [
    ...Array.from({ length: 9 }, (_, i) => pick(i, { genre: '政治', score: 10 })),
    ...Array.from({ length: 9 }, (_, i) => pick(20 + i, { genre: '国際', score: 9 })),
    ...Array.from({ length: 3 }, (_, i) => pick(40 + i, { genre: '社会・事件・事故', area: '日本', score: 8 })),
    ...Array.from({ length: 2 }, (_, i) => pick(50 + i, { genre: 'スポーツ', score: 8 })),
    pick(60, { genre: '災害・自然・天気', score: 5 }), pick(61, { genre: '科学・技術', score: 2 }),
  ];
  const out = S.choose(picks);
  assert.equal(out.filter(p => p.genre === '政治').length, 5);
  assert.ok(out.some(p => p.genre === '災害・自然・天気'));
  assert.ok(!out.some(p => p.genre === '科学・技術'));
});

test('金融は数字の行を含めて5件まで', () => {
  const picks = Array.from({ length: 9 }, (_, i) => pick(i, { genre: '金融' }));
  assert.equal(S.chooseFinance(picks, [{}, {}]).length, 3);
  assert.equal(S.chooseFinance([pick(1), pick(2, { event: 'e1' })]).length, 1);
});

test('AIの答え：形の違う行を捨て、番号違いは書き出しで直し、同じ出来事をまとめる', () => {
  const { parseLines, toPicks, applyCheck } = require('./collect.js');
  const heads = [{ title: '植松死刑囚の死刑執行', media: '時事', date: '20261229' }, { title: 'Cuba cuts ties with the US', media: 'BBC', date: '20261228' }, { title: '死刑執行に思い', media: '読売', date: '20261229' }];
  const a = parseLines('以下です\n1|植松死刑囚の死刑|日本|社会・事件・事故|8|植松聖|日本、死刑|\n1|Cuba cuts t|その他|国際|9|キューバ|キューバ、外交|キューバが断交\n3|死刑執行に思い|日本|社会・事件・事故|5|植松聖|日本|\n2|存在しない見出し|日本|政治|9|a|b|\n9|変|変|変|1|a|b|\n2|Cuba|その他|国', 25);
  const picks = toPicks(a, heads);
  assert.deepEqual(picks.map(p => p.title), ['植松死刑囚の死刑執行', 'キューバが断交', '死刑執行に思い']);
  assert.equal(picks[1].original, 'Cuba cuts ties with the US');
  assert.deepEqual(applyCheck(picks, '1|1|1|8|日本\n2|2|0|9|その他\n3|1|1|4|日本').map(p => [p.event, p.score]), [['#1', 8], ['#1', 4]]);
});

test('長い共通部分がある見出しは同じ出来事とみなす', () => {
  assert.ok(S.sameStory('相模原殺傷の植松聖死刑囚ら2人、死刑執行 法務省', '植松聖死刑囚含む2人の死刑執行'));
  assert.ok(!S.sameStory('トランプ氏、台湾を中国の一部と表現', 'トランプ氏、対中半導体規制法案に署名へ'));
  assert.ok(!S.sameStory('ロシア、米攻撃を「いわれのない侵略行為」と非難', '高市首相、米のキューバ攻撃「情報収集中」'));
});
