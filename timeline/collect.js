// その日に集めた素材（抽出前の news.csv）から年表に残すものを選び、仮置きCSV（timeline/pending.csv）にためる。
// 金融だけは別枠で選び、timeline/finance.csv にためる。
// AIは番号で選ぶだけ。見出しは元の文をそのまま使い、英語の見出しだけAIが訳す（原題を詳細2に残す）。
//   node timeline/collect.js                    … 一番新しい日の分
//   node timeline/collect.js 20260710 20261104  … 過去の日を指定（素材はgitの履歴から取り出す）
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const S = require('./select.js');

const ROOT = path.join(__dirname, '..');
const CSV = path.join(__dirname, 'pending.csv');
const FINANCE = path.join(__dirname, 'finance.csv');
const STATE = path.join(__dirname, 'state.json');
const HEADER = '日付,出来事,詳細,詳細2,タグ';
const TRIES = 3;
const MODEL = 'gemini-2.5-flash-lite';

const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8 });

// news.csv が更新された日ごとの、最後のコミット（日本時間）。新しい順
function rawDays() {
  const map = new Map();
  for (const l of git('log', '--format=%H %cd', '--date=format-local:%Y%m%d', '--', 'news.csv').trim().split('\n')) {
    const [hash, day] = l.split(' ');
    if (!map.has(day)) map.set(day, hash);
  }
  return map;
}
function marketAt(hash) {
  try { return JSON.parse(git('show', `${hash}:market.json`)).markets; } catch { return null; }  // 無い時期もある
}
function loadDay(day) {
  const days = rawDays();
  day = day || [...days.keys()][0];
  if (!days.has(day)) throw new Error(`${day} の素材がない`);
  const before = [...days.keys()].find(d => d < day);
  return {
    day, heads: S.parseRaw(git('show', `${days.get(day)}:news.csv`), day),
    market: marketAt(days.get(day)), prev: before ? marketAt(days.get(before)) : null,
  };
}

function prompt(heads, recent, note) {
  return `あなたは年表の編集者です。10年後、50年後にも参照される年表に残す出来事を、下の見出しの一覧から番号で選んでください。

# 残すもの
- その日に実際に起きた出来事：戦争、外交、政治、法律や制度の変更、裁判、死刑執行、事件、事故、災害、大雪などの交通の乱れ、著名人の死去、科学や技術の節目、企業の大きな出来事、文化、芸能、スポーツの節目
- 大きな出来事に対する各国や首相の反応（例：高市首相が「情報収集中」と述べた、ロシアが攻撃を非難した）

# 残さないもの
- 株、為替、金利、金融政策、銀行や証券のニュース（金融は別に集めている）
- 解説、分析、社説、予想、展望、インタビュー、体験談、商品の宣伝、生活の知恵
- 何が起きたのか見出しだけでは分からないもの。サイトのメニューや宣伝の文
- 「最近残した出来事」と同じ出来事（続報で新しい進展があったものは残してよい）

# 選び方
- 3つの欄に分けて選ぶ。general：全体から25件。domestic：日本国内の出来事から8件（芸能・スポーツは除く）。enter：芸能・スポーツ・エンタメ作品から6件（国内外どちらでもよい）
- general は、災害・自然・天気、政治、米国、日本、経済・企業、皇室、科学・技術、社会 のそれぞれから、残す価値のあるものを必ず探す。無い分野は無理に入れない
- 同じ出来事の見出しが複数あるときは、一番分かりやすい1つだけを選ぶ。媒体は通信社や新聞を優先し、5chや2chはほかにないときだけ
- 1つの大きな話題に偏らず、いろいろな分野から選ぶ
${note}
# 各項目
- no：見出しの番号
- event：出来事の短い名前。同じ出来事なら必ず同じ名前にする
- keywords：話題の中心になる固有名詞などを1〜3個（例：キューバ）。見出しにある言葉で書く
- area：${Object.keys(S.AREAS).join('、')} のどれか（日本で起きた、または日本の政府や人が主役なら日本。米国が主役なら米国）
- genre：${Object.keys(S.GENRES).join('、')} のどれか。戦争と外交は国際。死去はその人の分野
- ja：見出しが英語のときだけ、自然な日本語に訳した短い見出し。日本語の見出しなら空文字
- score：年表に残す価値を1〜10で
- tags：年表のタグを2〜4個。国名と分野を短い言葉で（例：アメリカ、戦争）

# 最近残した出来事
${recent.length ? recent.map(t => '- ' + t).join('\n') : 'なし'}

# 見出しの一覧
${heads.map((h, i) => `${i + 1}. ${h.title}（${h.media}）${h.date}`).join('\n')}`;
}

function financePrompt(heads, recent) {
  return `あなたは金融史の記録係です。後から市場や金融の流れを振り返るために、下の見出しの一覧から今日の金融の出来事を8〜10件、番号で選んでください。

- 残すもの：金融政策と利上げ・利下げ、為替介入、株・為替・金利・原油や金の大きな動きや節目、銀行・証券・保険・暗号資産の出来事や不祥事、大型の上場や買収、重要な経済統計
- 残さないもの：予想、展望、解説、個別株の売買材料、宣伝、値だけの表
- 同じ出来事は1つだけ選ぶ
- 日々の値動きは、その日を代表する1〜2件まで。score を低くする
- 各項目の意味：no 番号／event 出来事の短い名前／keywords 話題の固有名詞1〜3個／area ${Object.keys(S.AREAS).join('、')}／genre は必ず 金融／ja 見出しが英語のときだけ日本語訳、日本語なら空文字／score 後から参照される価値1〜10／tags 国名と分野を短く2〜4個（例：日本、金融政策）

# 最近残した出来事（同じものは選ばない）
${recent.length ? recent.map(t => '- ' + t).join('\n') : 'なし'}

# 見出しの一覧
${heads.map((h, i) => `${i + 1}. ${h.title}（${h.media}）`).join('\n')}`;
}

const item = {
  type: 'object',
  properties: {
    no: { type: 'integer' }, event: { type: 'string' },
    keywords: { type: 'array', maxItems: 3, items: { type: 'string' } },
    area: { type: 'string', enum: Object.keys(S.AREAS), format: 'enum' },
    ja: { type: 'string' }, genre: { type: 'string', enum: Object.keys(S.GENRES), format: 'enum' }, score: { type: 'integer' },
    tags: { type: 'array', maxItems: 4, items: { type: 'string' } },
  },
  required: ['no', 'event', 'keywords', 'area', 'ja', 'genre', 'score', 'tags'],
};
const schema = {
  type: 'object',
  properties: { general: { type: 'array', maxItems: 25, items: item }, domestic: { type: 'array', maxItems: 8, items: item }, enter: { type: 'array', maxItems: 6, items: item } },
  required: ['general', 'domestic', 'enter'],
};

const listSchema = { type: 'array', maxItems: 10, items: item };

async function askGemini(text, temperature, responseSchema) {
  const { GoogleGenerativeAI } = require('@google/generative-ai');
  const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({
    model: MODEL,
    generationConfig: { temperature, responseMimeType: 'application/json', responseSchema, maxOutputTokens: 9000 },
  }, { timeout: 60000 });   // 応答が終わらないときは打ち切って、やり直す
  const t = Date.now();
  const res = (await model.generateContent(text)).response;
  console.log(`  AI応答 ${((Date.now() - t) / 1000).toFixed(0)}秒 ${res.usageMetadata?.candidatesTokenCount || '?'}トークン`);
  return JSON.parse(res.text());
}

// 2段目：選んだ候補だけを見直し、同じ出来事をまとめ、出来事でないものを外す
const checkSchema = {
  type: 'array', maxItems: 40,
  items: {
    type: 'object',
    properties: { no: { type: 'integer' }, same: { type: 'integer' }, happened: { type: 'boolean' } },
    required: ['no', 'same', 'happened'],
  },
};
function checkPrompt(picks) {
  return `下の見出しの一覧を1件ずつ確かめ、全件について答えてください。
- same：同じ出来事を伝える見出しが、自分より前の番号にあれば、その一番小さい番号。無ければ自分の番号。
  例：「キューバ外相、米との断交を表明」と「キューバ、米国との外交関係を断絶」は同じ。「植松死刑囚の死刑執行」と「死刑執行に被害者の支援者ら思い」も同じ。
  違う国や人の反応（ロシアが非難、高市首相が発言）は別の出来事とする。
- happened：実際に起きた出来事なら true。解説、分析、予想、体験談、心境を語る記事、一般論、宣伝なら false。

${picks.map((p, i) => `${i + 1}. ${p.title}`).join('\n')}`;
}
function applyCheck(picks, answer) {
  const by = new Map(answer.map(a => [a.no, a]));
  return picks.map((p, i) => {
    const a = by.get(i + 1);
    const same = a && a.same >= 1 && a.same <= i + 1 ? a.same : i + 1;
    return { ...p, event: `#${same}`, drop: a ? !a.happened : false };
  }).filter(p => !p.drop);
}

// AIの答えを元の見出しに結び付ける。番号が無いものは捨てる
function toPicks(answer, heads) {
  const map = new Map();
  for (const a of [...(answer.general || []), ...(answer.domestic || []), ...(answer.enter || [])]) {
    const h = heads[a.no - 1];
    if (!h || map.has(a.no) || !(a.genre in S.GENRES)) continue;
    const english = !/[ぁ-んァ-ヶ一-龠]/.test(h.title);
    if (english && !(a.ja || '').trim()) continue;
    const tags = (a.tags || []).slice(0, 4);
    if (a.area === '日本' && !tags.includes('日本')) tags.unshift('日本');
    if (tags.includes('日本')) tags.push('令和');
    map.set(a.no, {
      ...h, ...(english && { title: S.cleanTitle(a.ja), original: h.title }), event: a.event || h.title, area: a.area, genre: a.genre, score: +a.score || 0, tags,
      keywords: (a.keywords || []).map(k => k.trim()).filter(k => k && !['日本', '米国', 'アメリカ', '米', '政府'].includes(k)),
    });
  }
  return [...map.values()];
}

async function collect({ day, ask = askGemini } = {}) {
  const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
  const data = loadDay(day);
  if (state[data.day]) { console.log(`${data.day} は収集済み`); return null; }

  // 仮置きから消したニュースがまた入らないよう、直前7日に選んだ見出しを渡す
  const t = Date.UTC(+data.day.slice(0, 4), +data.day.slice(4, 6) - 1, +data.day.slice(6, 8));
  const from = new Date(t - 7 * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  const recent = Object.keys(state).filter(d => d >= from && d < data.day).flatMap(d => state[d].titles);
  const heads = data.heads.filter(h => S.usable(h) && !recent.includes(h.title));
  if (heads.length < S.RULES.min) throw new Error(`${data.day} の見出しが足りない（${heads.length}件）`);
  console.log(`== ${data.day}: 素材${data.heads.length}件 → 候補${heads.length}件`);
  const fixed = S.marketRows(data.market, data.prev).filter(r => !recent.includes(r.title)).slice(0, 3);

  let best = null, lastError = null, note = '';
  for (let i = 0; i < TRIES; i++) {
    try {
      const picks = toPicks(await ask(prompt(heads, recent, note), 0.2 + i * 0.2, schema), heads).sort((a, b) => b.score - a.score);
      const checked = applyCheck(picks, await ask(checkPrompt(picks), 0, checkSchema)).filter(p => p.genre !== '金融');
      const out = S.choose(checked);
      const ng = S.shortage(out);
      console.log(`${i + 1}回目：AIの候補${picks.length}件 → 見直し後${checked.length}件 → 採用${out.length}件${ng.length ? '（不足 ' + ng.join('、') + '）' : ''}`);
      if (!best || ng.length < best.ng.length || (ng.length === best.ng.length && out.length > best.out.length)) best = { out, ng };
      if (!ng.length) break;
      note = `- 前回は件数が足りなかった（${ng.join('、')}）。各欄の件数を必ず守る\n`;
    } catch (e) { lastError = e; console.log(`${i + 1}回目：失敗 ${e.message}`); }
  }
  if (!best || !best.out.length) throw lastError || new Error('1件も選べなかった');
  if (best.ng.length) console.log(`::warning::${data.day} 件数が足りないまま保存：${best.ng.join('、')}`);

  const rows = best.out;

  // 金融。ここが失敗しても、年表候補のほうは保存する
  let finance = fixed;
  try {
    const all = data.heads.filter(h => !recent.includes(h.title));
    const picks = toPicks({ general: (await ask(financePrompt(all, recent), 0.2, listSchema)) }, all);
    finance = [...fixed, ...S.chooseFinance(applyCheck(picks, await ask(checkPrompt(picks), 0, checkSchema)), fixed)];
  } catch (e) { console.log(`::warning::${data.day} 金融は失敗：${e.message}`); }

  append(CSV, rows);
  if (finance.length) append(FINANCE, finance);
  // どのAIで選んだかも残す。AIが賢くなったら、素材（gitの履歴）から選び直せる
  state[data.day] = { model: MODEL, titles: [...rows, ...finance].map(r => r.original || r.title) };
  fs.writeFileSync(STATE, JSON.stringify(state, null, 1) + '\n');
  rows.forEach(r => console.log(`[${r.genre}/${r.area}/${r.score}] ${S.toCsvLine(r)}`));
  finance.forEach(r => console.log(`[★金融/${r.score || '数字'}] ${S.toCsvLine(r)}`));
  return { rows, finance };
}

function append(file, rows) {
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').slice(1) : [];
  const lines = [...old, ...rows.map(S.toCsvLine)].sort((a, b) => a.slice(0, 8).localeCompare(b.slice(0, 8)));
  fs.writeFileSync(file, [HEADER, ...lines].join('\n') + '\n');
}

async function main(days) {
  let failed = 0;
  for (const day of days.length ? days : [undefined]) {
    try { await collect({ day }); } catch (e) { failed++; console.error(`${day || '最新日'} 失敗：${e.stack}`); }
  }
  if (failed) process.exitCode = 1;
}
if (require.main === module) main(process.argv.slice(2));
module.exports = { collect, toPicks, applyCheck, loadDay, prompt };
