// その日のニュースから年表に残すものを選び、仮置きCSV（timeline/pending.csv）にためる。
// 見出しの文はAIに書かせず、元の見出しをそのまま使う（AIは番号で選ぶだけ）。
//   node timeline/collect.js            … 一番新しい日の分
//   node timeline/collect.js 20261229   … 日を指定
const fs = require('fs');
const path = require('path');
const S = require('./select.js');

const ROOT = path.join(__dirname, '..');
const CSV = path.join(__dirname, 'pending.csv');
const STATE = path.join(__dirname, 'state.json');
const HEADER = '日付,出来事,詳細,詳細2,タグ';
const TRIES = 3;

function loadDay(day) {
  const dir = path.join(ROOT, 'warehouse');
  const files = fs.readdirSync(dir).filter(f => /^\d{12}\.text$/.test(f)).sort();
  day = day || files.at(-1)?.slice(0, 8);
  // 同じ日に複数あるので、見出しが一番多いものを使う
  const best = files.filter(f => f.startsWith(day))
    .map(f => S.parseHeadlines(fs.readFileSync(path.join(dir, f), 'utf8')))
    .sort((a, b) => b.length - a.length)[0] || [];
  const t = Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8));
  const from = new Date(t - 2 * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  return { day, heads: best.filter(h => h.date >= from && h.date <= day) };
}

function prompt(heads, recent, note) {
  return `あなたは年表の編集者です。10年後、50年後にも参照される年表に残す出来事を、下の見出しの一覧から番号で選んでください。

# 残すもの
- その日に実際に起きた出来事：戦争、外交、政治、法律や制度の変更、裁判、死刑執行、事件、事故、災害、大雪などの交通の乱れ、著名人の死去、科学や技術の節目、企業の大きな出来事、文化、芸能、スポーツの節目
- 大きな出来事に対する各国や首相の反応（例：高市首相が「情報収集中」と述べた、ロシアが攻撃を非難した）
- 株や為替は、記録的な大きな動きだけ

# 残さないもの
- 解説、分析、社説、予想、展望、インタビュー、体験談、商品の宣伝、生活の知恵
- 何が起きたのか見出しだけでは分からないもの
- 「最近残した出来事」と同じ出来事（続報で新しい進展があったものは残してよい）

# 選び方
- 3つの欄に分けて選ぶ。general：全体から25件。domestic：日本国内の出来事から8件（芸能・スポーツは除く）。enter：芸能・スポーツ・エンタメ作品から6件（国内外どちらでもよい）
- general は、災害・自然・天気、政治、米国、日本、金融、経済・企業、皇室、科学・技術、社会 のそれぞれから、残す価値のあるものを必ず探す。無い分野は無理に入れない
- 同じ出来事の見出しが複数あるときは、一番分かりやすい1つだけを選ぶ。媒体は通信社や新聞を優先し、5chや2chはほかにないときだけ
- 1つの大きな話題に偏らず、いろいろな分野から選ぶ
${note}
# 各項目
- no：見出しの番号
- event：出来事の短い名前。同じ出来事なら必ず同じ名前にする
- keywords：話題の中心になる固有名詞などを1〜3個（例：キューバ）。見出しにある言葉で書く
- area：${Object.keys(S.AREAS).join('、')} のどれか（日本で起きた、または日本の政府や人が主役なら日本。米国が主役なら米国）
- genre：${Object.keys(S.GENRES).join('、')} のどれか。戦争と外交は国際。死去はその人の分野
- score：年表に残す価値を1〜10で
- tags：年表のタグを2〜4個。国名と分野を短い言葉で（例：アメリカ、戦争）

# 最近残した出来事
${recent.length ? recent.map(t => '- ' + t).join('\n') : 'なし'}

# 見出しの一覧
${heads.map((h, i) => `${i + 1}. ${h.title}（${h.media}）${h.date}`).join('\n')}`;
}

const item = {
  type: 'object',
  properties: {
    no: { type: 'integer' }, event: { type: 'string' },
    keywords: { type: 'array', items: { type: 'string' } },
    area: { type: 'string', enum: Object.keys(S.AREAS), format: 'enum' },
    genre: { type: 'string', enum: Object.keys(S.GENRES), format: 'enum' }, score: { type: 'number' },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['no', 'event', 'keywords', 'area', 'genre', 'score', 'tags'],
};
const schema = {
  type: 'object',
  properties: { general: { type: 'array', items: item }, domestic: { type: 'array', items: item }, enter: { type: 'array', items: item } },
  required: ['general', 'domestic', 'enter'],
};

async function askGemini(text, temperature) {
  const { GoogleGenerativeAI } = require('@google/generative-ai');
  const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({
    model: 'gemini-2.5-flash-lite',
    generationConfig: { temperature, responseMimeType: 'application/json', responseSchema: schema },
  });
  return JSON.parse((await model.generateContent(text)).response.text());
}

// AIの答えを元の見出しに結び付ける。番号が無いものは捨てる
function toPicks(answer, heads) {
  const map = new Map();
  for (const a of [...(answer.general || []), ...(answer.domestic || []), ...(answer.enter || [])]) {
    const h = heads[a.no - 1];
    if (!h || map.has(a.no) || !(a.genre in S.GENRES)) continue;
    const tags = (a.tags || []).slice(0, 4);
    if (a.area === '日本' && !tags.includes('日本')) tags.unshift('日本');
    if (tags.includes('日本')) tags.push('令和');
    map.set(a.no, {
      ...h, event: a.event || h.title, area: a.area, genre: a.genre, score: +a.score || 0, tags,
      keywords: (a.keywords || []).map(k => k.trim()).filter(k => k && !['日本', '米国', 'アメリカ', '米', '政府'].includes(k)),
    });
  }
  return [...map.values()];
}

async function collect({ day, ask = askGemini } = {}) {
  const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { days: [], recent: [] };
  const data = loadDay(day);
  if (state.days.includes(data.day)) { console.log(`${data.day} は収集済み`); return null; }
  const known = new Set(state.recent.map(r => r.title));
  const heads = data.heads.filter(h => S.usable(h) && !known.has(h.title));
  if (heads.length < S.RULES.min) throw new Error(`${data.day} の見出しが足りない（${heads.length}件）`);
  console.log(`${data.day}: 見出し${data.heads.length}件 → 候補${heads.length}件`);

  // 数字の判定は、いちばん新しい日の分だけ（market.json はその日の値しかないため）
  let market = null;
  if (!day) { try { market = JSON.parse(fs.readFileSync(path.join(ROOT, 'market.json'), 'utf8')).markets; } catch { /* 無ければ見出しだけで選ぶ */ } }
  const fixed = S.marketRows(market, state.market).filter(r => !state.recent.some(x => x.key === r.key)).slice(0, 3);

  let best = null, lastError = null, note = '';
  for (let i = 0; i < TRIES; i++) {
    try {
      const out = S.choose(toPicks(await ask(prompt(heads, state.recent.map(r => r.title), note), 0.2 + i * 0.2), heads), fixed);
      const ng = S.shortage(out, fixed);
      if (!best || ng.length < best.ng.length || (ng.length === best.ng.length && out.length > best.out.length)) best = { out, ng };
      if (!ng.length) break;
      console.log(`${i + 1}回目：不足 ${ng.join('、')}`);
      note = `- 前回は件数が足りなかった（${ng.join('、')}）。各欄の件数を必ず守る\n`;
    } catch (e) { lastError = e; console.log(`${i + 1}回目：失敗 ${e.message}`); }
  }
  if (!best || !(best.out.length + fixed.length)) throw lastError || new Error('1件も選べなかった');
  if (best.ng.length) console.log(`::warning::件数が足りないまま保存：${best.ng.join('、')}`);

  const rows = [...fixed, ...best.out].sort((a, b) => a.date.localeCompare(b.date));
  const old = fs.existsSync(CSV) ? fs.readFileSync(CSV, 'utf8').trimEnd() : HEADER;
  fs.writeFileSync(CSV, [old, ...rows.map(S.toCsvLine)].join('\n') + '\n');

  // 仮置きから消したニュースが翌日また入らないよう、選んだ見出しを7日分覚えておく
  const days = [...state.days, data.day].sort();
  const keep = [...new Set(days)].slice(-7)[0];
  state.recent = [...state.recent, ...rows.map(r => ({ day: data.day, title: r.title, ...(r.key && { key: r.key }) }))].filter(r => r.day >= keep);
  state.days = days;
  if (market?.usdjpy) state.market = { usdjpy: { value: market.usdjpy.value, date: market.usdjpy.date } };
  fs.writeFileSync(STATE, JSON.stringify(state, null, 1) + '\n');
  rows.forEach(r => console.log(S.toCsvLine(r)));
  console.log(`${rows.length}件を追加`);
  return rows;
}

if (require.main === module) {
  collect({ day: process.argv[2] || undefined }).catch(e => { console.error(e); process.exitCode = 1; });
}
module.exports = { collect, toPicks, loadDay, prompt };
