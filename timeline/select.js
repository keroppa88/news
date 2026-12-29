// 年表の仮置きに入れるニュースを選ぶルール（AIを使わない部分）
// 件数などを変えたいときは、この RULES の数字を直す。

const RULES = {
  min: 10,            // 1日の最低件数
  max: 15,            // 1日の最大件数
  sameKeywordMax: 5,  // 同じ系統（分類）・同じキーワードの上限
  domesticMin: 3,     // 国内ニュースの最低件数（芸能・スポーツは数えない）
  enterMin: 2,        // 芸能・スポーツの最低件数
  coverScore: 5,      // 各分類から1件ずつ拾うときの最低点。これ未満なら無理に入れない
  extraScore: 7,      // 11件目からは、AIの点数（10点満点）がこれ以上のものだけ
  financeMax: 5,      // 金融（別ファイル finance.csv）の1日の上限
  stockPercent: 3,    // 株価指数が1日でこの％以上動いたら残す
  usdjpyYen: 3,       // ドル円が前回からこの円数以上動いたら残す
};

// 分類。AIには左の genre と area を答えさせ、右の分類にまとめる
const GENRES = {
  '災害・自然・天気': '天災・自然・天気', '政治': '政治', '国際': '国際', '金融': '金融', '経済・企業': '経済・企業',
  '皇室': 'ワイドショー', '芸能': 'ワイドショー', 'スポーツ': 'ワイドショー', 'エンタメ作品': 'ワイドショー',
  '科学・技術': '科学', '社会・事件・事故': '社会',
};
const AREAS = { '日本': '日本', '米国': '米国', 'その他': '' };
const COVER = ['天災・自然・天気', '政治', '米国', '日本', '経済・企業', 'ワイドショー', '科学', '社会'];
const inClass = (p, name) => GENRES[p.genre] === name || AREAS[p.area] === name;

// ---- 抽出前の素材（news.csv）の読み取り ----
// 1行に1つ、"見出し" が並ぶ。●●媒体●● が区切り。「3 時間前」などの行は直前の見出しの時刻
const NOISE = /cookie|privacy|subscribe|sign ?(up|in)|newsletter|©|copyright|advertis|最新\d+スレッド|ログイン|会員登録|利用規約|もっと見る|おすすめ記事|アクセスランキング|#N\/A/i;

function parseRaw(text, day) {
  const base = Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8), 6, 30); // 収集は朝6時半ごろ
  const ymd = t => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');
  const byMonthDay = (m, d) => {
    let y = +day.slice(0, 4);
    if (+m > +day.slice(4, 6)) y--;                       // 1月に集めた12月の記事
    return `${y}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`;
  };
  const list = [], seen = new Set();
  let media = '', last = null;
  // 「,BBC,見出し,yahooスポーツ1,見出し」のように横に並んだ行は、1つずつの行に分ける
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/).flatMap(l => (/^,[^,]*,/.test(l) ? l.split(',').slice(1).filter(c => c.trim().length >= 9 && !/^yahoo\S*\d+$|曜日[)）]/.test(c.trim())) : [l]));
  for (const raw of lines) {
    let line = raw.trim().replace(/^"|"$/g, '').replace(/""/g, '"').trim();
    const head = line.match(/^●●(.+?)●●$/);
    if (head) { media = head[1]; last = null; continue; }
    const ago = line.match(/^(\d+)\s*(分|時間|日)前$/);
    if (ago) { if (last) last.date = ymd(base - ago[1] * { 分: 6e4, 時間: 36e5, 日: 864e5 }[ago[2]]); last = null; continue; }
    const md = line.match(/^(\d{1,2})\/(\d{1,2})\([日月火水木金土]\)/);
    if (md) { if (last) last.date = byMonthDay(md[1], md[2]); last = null; continue; }
    let date = day;
    const tail = line.match(/[（(](\d{1,2})\/(\d{1,2})(?:\s+\d{1,2}:\d{2})?[)）]$/);
    if (tail) { date = byMonthDay(tail[1], tail[2]); line = line.slice(0, tail.index); }
    let from = media;
    const src = line.match(/[（(]([^（()）]{2,20})[)）]$/);  // 末尾の媒体名
    if (src && /通信|新聞|ニュース|放送|News|ロイター|ブルームバーグ/i.test(src[1])) { from = src[1]; line = line.slice(0, src.index); }
    const title = cleanTitle(line);
    const japanese = /[ぁ-んァ-ヶ一-龠]/.test(title);
    if (title.length < (japanese ? 9 : 25) || title.length > 160 || NOISE.test(title) || seen.has(title)) { last = null; continue; }
    seen.add(title);
    last = { title, media: from, date };
    list.push(last);
  }
  // 3日以上前の記事は使わない
  const oldest = ymd(base - 2 * 864e5);
  return list.filter(h => h.date >= oldest && h.date <= day);
}

function cleanTitle(s) {
  return s
    .replace(/^\d+[.．]\s*/, '')
    .replace(/^\[[^\]]*\]\s*/, '')            // [産経/社会]
    .replace(/^＜[^＞]*＞\s*/, '')             // ＜独自＞
    .replace(/\s*-\s*(BigGo ファイナンス|日本経済新聞|みんかぶ FX\/為替|ｄメニューニュース)$/, '')
    .replace(/^速報[:：]?\s*/, '')
    .replace(/\s*[|｜]\s*(ロイター|Reuters|BBC).*$/i, '')
    .replace(/\s*[-－]\s*(Bloomberg(\.com)?|Yahoo!ニュース)\s*$/i, '')
    .replace(/（TBS CROSS DIG[^）]*）/, '')
    .replace(/\s*★\d+$/, '')
    .replace(/[\u200b-\u200d\u2060]/g, '')
    .replace(/,/g, '、').replace(/"/g, '')
    .replace(/\s+/g, ' ').trim();
}

// ---- 株・為替の見出し：大きな動きだけ通す ----
const MARKET = /日経平均|ＴＯＰＩＸ|TOPIX|ダウ|ナスダック|Ｓ＆Ｐ|S&P|(米国?|ＮＹ|NY|日本|東京|欧州|中国)株|株価|株先物|株式市場|為替|外為|円相場|円安|円高|円下落|円急|ドル.?円|ドルは?\s*1[0-9]{2}円|1ドル|１ドル|1[0-9]{2}円(台|前半|後半)|債券|利回り|長期金利/i;
const FORECAST = /展望|見通し|予想|視点|焦点|可能性|警戒|観測|か$|？$|\?$/;

function bigMarketTitle(title) {
  const t = title.normalize('NFKC');
  if (FORECAST.test(t)) return false;
  const years = [...t.matchAll(/(\d+)年ぶり/g)].some(m => +m[1] >= 10);
  const pct = [...t.matchAll(/(\d+(?:\.\d+)?)(?:%|パーセント)(?:超)?(?:の)?(?:急落|急騰|暴落|安|高|下落|上昇)/g)]
    .some(m => +m[1] >= RULES.stockPercent);
  return years || pct || /過去最(大|安)|史上最(大|安)|暴落|為替介入を?(実施|決行)|介入に踏み切/.test(t);
}
const isMarket = title => MARKET.test(title.normalize('NFKC')) || MARKET.test(title);
const usable = h => !isMarket(h.title) || bigMarketTitle(h.title);

// ---- 株・為替の数字：大きく動いた日だけ行を作る ----
function marketRows(market, prev) {
  const rows = [];
  const ymd = s => (String(s || '').match(/^(\d{4})\/(\d{2})\/(\d{2})/) || []).slice(1).join('');
  const names = { nikkei: ['日経平均', '日本'], dow: ['NYダウ', 'アメリカ'], nasdaq: ['ナスダック', 'アメリカ'], sp500: ['S&P500', 'アメリカ'] };
  for (const [key, [name, country]] of Object.entries(names)) {
    const q = market?.[key];
    const date = ymd(q?.date);
    if (!date || !Number.isFinite(q.percent) || Math.abs(q.percent) < RULES.stockPercent) continue;
    const move = q.percent > 0 ? '上昇' : '下落';
    const det = Number.isFinite(q.value) ? `終値${q.value}。` : '';
    rows.push({ date, title: `${name}が1日で${Math.abs(q.percent)}％${move}`, det, media: '楽天証券', tags: ['経済', '株', country], key: `${key}${date}` });
  }
  const now = market?.usdjpy, old = prev?.usdjpy;
  const date = ymd(now?.date);
  if (date && Number.isFinite(now.value) && Number.isFinite(old?.value) && ymd(old.date) !== date) {
    const diff = now.value - old.value;
    if (Math.abs(diff) >= RULES.usdjpyYen) {
      rows.push({
        date, title: `ドル円が${old.value}円から${now.value}円へ、${Math.abs(diff).toFixed(1)}円の${diff > 0 ? '円安' : '円高'}`,
        det: `前回の記録は${old.date}。`, media: '楽天証券', tags: ['経済', '為替', '日本'], key: `usdjpy${date}`,
      });
    }
  }
  return rows;
}

// 同じ文字の並びが長く共通する見出しは、同じ出来事とみなす（例：植松聖死刑囚…、外交関係を断絶…）
function sameStory(a, b) {
  const n = t => t.normalize('NFKC').replace(/[\s「」『』、。・"'()\-–—―:：＝=]/g, '');
  const x = n(a), y = n(b);
  for (let i = 0; i + 6 <= x.length; i++) {
    for (let len = 6; i + len <= x.length; len++) {
      const part = x.slice(i, i + len);
      if (!y.includes(part)) break;
      if (len >= 10 || (part.match(/[一-龠]/g) || []).length >= 5) return true;
    }
  }
  return false;
}

// ---- 件数のルールに合わせて選ぶ ----
// picks: { title, media, date, event, keywords, area, genre, score, tags }
const isEnter = p => ['芸能', 'スポーツ', 'エンタメ作品'].includes(p.genre);
const isDomestic = p => p.area === '日本' && !isEnter(p);

function choose(picks, fixed = []) {
  const sorted = [...picks].sort((a, b) => b.score - a.score);
  const out = [];
  const room = RULES.max - fixed.length;
  const events = new Set(), titles = new Set();
  const hits = (p, k) => p.title.includes(k) || p.keywords.includes(k);
  const canAdd = p => {
    if (out.length >= room || titles.has(p.title) || events.has(p.event) || out.some(o => sameStory(o.title, p.title))) return false;
    if (out.filter(o => GENRES[o.genre] === GENRES[p.genre]).length >= RULES.sameKeywordMax) return false;
    return p.keywords.every(k => out.filter(o => hits(o, k)).length < RULES.sameKeywordMax);
  };
  const add = p => { out.push(p); events.add(p.event); titles.add(p.title); };
  const fill = (test, n) => {
    for (const p of sorted) {
      if (out.filter(test).length >= n) break;
      if (test(p) && canAdd(p)) add(p);
    }
  };
  fill(isDomestic, RULES.domesticMin);     // 先に必ず入れる枠を取る
  fill(isEnter, RULES.enterMin);
  for (const name of COVER) fill(p => inClass(p, name) && (p.score >= RULES.coverScore || out.some(o => inClass(o, name))), 1);
  for (const p of sorted) {                // 残りは点数の高い順
    const total = out.length + fixed.length;
    if (total >= RULES.min && p.score < RULES.extraScore) break;
    if (canAdd(p)) add(p);
  }
  return out;
}

// 金融：1日の上限まで、点数の高い順。同じ出来事は1件
function chooseFinance(picks, fixed = []) {
  const events = new Set(), out = [];
  for (const p of [...picks].sort((a, b) => b.score - a.score)) {
    if (fixed.length + out.length >= RULES.financeMax) break;
    if (!events.has(p.event) && !out.some(o => sameStory(o.title, p.title))) { out.push(p); events.add(p.event); }
  }
  return out;
}

function shortage(out, fixed = []) {
  const ng = [];
  const total = out.length + fixed.length;
  if (total < RULES.min) ng.push(`全体${total}件`);
  const d = out.filter(isDomestic).length, e = out.filter(isEnter).length;
  if (d < RULES.domesticMin) ng.push(`国内${d}件`);
  if (e < RULES.enterMin) ng.push(`芸能・スポーツ${e}件`);
  return ng;
}

// ---- 年表と同じ形のCSVの行にする ----
function toCsvLine(p) {
  const c = s => String(s || '').replace(/[,\r\n"]/g, m => (m === ',' ? '、' : ' ')).trim();
  const tags = [...new Set([...p.tags.map(c).filter(Boolean), 'news由来'])];
  return [p.date, c(p.title), c(p.det), `日付は報道日。出典：${c(p.media)}${p.original ? `。原題：${c(p.original)}` : ''}`, ...tags].join(',');
}

module.exports = { RULES, GENRES, AREAS, parseRaw, cleanTitle, isMarket, bigMarketTitle, usable, marketRows, sameStory, choose, chooseFinance, shortage, toCsvLine, isDomestic, isEnter };
