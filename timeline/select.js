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
const COVER = ['天災・自然・天気', '政治', '米国', '日本', '金融', '経済・企業', 'ワイドショー', '科学', '社会'];
const inClass = (p, name) => GENRES[p.genre] === name || AREAS[p.area] === name;

// ---- 見出しの読み取り ----
// 例： 「米軍が…… (ロイター) 2026/12/28」
function parseHeadlines(text) {
  const list = [], seen = new Set();
  for (const raw of text.split('\n')) {
    const m = raw.trim().match(/^(.+?)\s*[（(]([^（()）]+)[)）]\s*(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
    if (!m) continue;
    const title = cleanTitle(m[1]);
    if (!title || seen.has(title)) continue;
    seen.add(title);
    list.push({ title, media: m[2].trim(), date: m[3] + m[4].padStart(2, '0') + m[5].padStart(2, '0') });
  }
  return list;
}

function cleanTitle(s) {
  return s
    .replace(/^\d+[.．]\s*/, '')
    .replace(/^\[[^\]]*\]\s*/, '')            // [産経/社会]
    .replace(/^＜[^＞]*＞\s*/, '')             // ＜独自＞
    .replace(/^速報[:：]?\s*/, '')
    .replace(/\s*★\d+$/, '')
    .replace(/,/g, '、').replace(/"/g, '')
    .replace(/\s+/g, ' ').trim();
}

// ---- 株・為替の見出し：大きな動きだけ通す ----
const MARKET = /日経平均|ＴＯＰＩＸ|TOPIX|ダウ|ナスダック|Ｓ＆Ｐ|S&P|(米国?|ＮＹ|NY|日本|東京|欧州|中国)株|株価|株先物|株式市場|為替|外為|円相場|円安|円高|円下落|円急|ドル.?円|ドル\s*1[0-9]{2}円|1ドル|１ドル|1[0-9]{2}円(台|前半|後半)|債券|利回り|長期金利/i;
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
    if (out.length >= room || titles.has(p.title) || events.has(p.event)) return false;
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
  return [p.date, c(p.title), c(p.det), `出典：${c(p.media)}`, ...tags].join(',');
}

module.exports = { RULES, GENRES, AREAS, parseHeadlines, cleanTitle, isMarket, bigMarketTitle, usable, marketRows, choose, shortage, toCsvLine, isDomestic, isEnter };
