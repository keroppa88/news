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

const FORMAT = `# 出力の形
1件を1行で、次の8項目を | で区切って書く。説明や見出し、空行は書かない。件数を超えたら止める。
番号|書き出し|地域|分類|点数|話題の固有名詞|タグ|訳
- 番号：見出しの番号（数字だけ）
- 書き出し：一覧にある見出しの最初の10文字をそのまま写す。英語の見出しなら英語のまま最初の4語を写す（訳さない）
- 地域：${Object.keys(S.AREAS).join('、')} のどれか（日本で起きた、または日本の政府や人が主役なら日本。米国が主役なら米国）
- 分類：${Object.keys(S.GENRES).join('、')} のどれか。戦争と外交は国際。死去はその人の分野
- 点数：後から参照される価値を1〜10の整数
- 話題の固有名詞：1〜3個。見出しにある言葉で、「、」で区切る（例：キューバ）
- タグ：国名と分野を短く2〜4個。「、」で区切る（例：アメリカ、戦争）
- 訳：見出しが英語のときだけ、自然な日本語に訳した短い見出し。日本語の見出しなら空
例：12|米軍がハバナ空爆、キ|米国|国際|9|キューバ|アメリカ、キューバ、戦争|
例：35|Cuba cuts diplomatic ties|その他|国際|9|キューバ|キューバ、アメリカ、外交|キューバが米国と断交`;

const listText = heads => `# 見出しの一覧
${heads.map((h, i) => `${i + 1}. ${h.title}（${h.media}）`).join('\n')}`;
const recentText = recent => `# 最近残した出来事（同じものは選ばない。新しい進展は選んでよい）
${recent.length ? recent.map(t => '- ' + t).join('\n') : 'なし'}`;

// 1段目：素材を小分けにして、残す候補を挙げさせる（一度に全部見せると番号を取り違え、先頭ばかり選ぶため）
const CHUNK = 100;
const PER_CHUNK = 12;
function prompt(heads, recent, english) {
  return `あなたは年表の編集者です。後の時代の人が「この日はこんなことがあり、同時にこんなことも報じられていたのか」と時代背景を知るための年表を作っています。下の見出しの一覧から、残す出来事を最大${PER_CHUNK}件選んでください。残す価値のあるものが少なければ、少なくてよい。

# 残すもの
- その日に実際に起きた出来事：戦争、外交、政治、法律や制度の変更、裁判、死刑執行、事件、事故、災害、大雪などの交通の乱れ、著名人の死去、皇室、科学や技術の節目、企業の大きな出来事、値上げや流行など暮らしの変化
- 芸能、スポーツ、エンタメ作品：試合の結果、記録、引退、受賞、作品の公開やヒットなど
- 大きな出来事に対する各国や首相の反応（例：高市首相が「情報収集中」と述べた、ロシアが攻撃を非難した）
- 金融：金融政策、利上げ・利下げ、為替介入、株・為替・金利・原油や金の大きな動き、銀行・証券・暗号資産の出来事や不祥事、重要な経済統計。分類は 金融 にする

# 残さないもの
- 解説、分析、社説、予想、展望、インタビュー、体験談、商品の宣伝、生活の知恵
- 何が起きたのか見出しだけでは分からないもの。サイトのメニューや宣伝の文
- 同じ出来事の見出しが複数あるときは、一番分かりやすい1つだけを選ぶ

${FORMAT}

${recentText(recent)}

${english ? '# 注意\nこの一覧は英語です。8項目目の「訳」に、自然な日本語の短い見出しを必ず書いてください。\n\n' : ''}${listText(heads)}`;
}

async function askGemini(text, temperature, maxOutputTokens) {
  const { GoogleGenerativeAI } = require('@google/generative-ai');
  const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({
    model: MODEL, generationConfig: { temperature, maxOutputTokens },
  }, { timeout: 60000 });   // 応答が終わらないときは打ち切って、やり直す
  return (await model.generateContent(text)).response.text();
}

// 「番号|書き出し|地域|…」の行だけを読む。途中で切れた行や形の違う行は捨てる
function parseLines(text, max) {
  return text.split('\n').map(l => l.trim().split('|').map(c => c.trim()))
    .filter(c => /^\d+$/.test(c[0]) && c.length >= 7 && c[2] in S.AREAS && c[3] in S.GENRES)
    .slice(0, max)
    .map(([no, start, area, genre, score, keywords, tags, ja]) => ({
      no: +no, start, area, genre, score: +score || 0, ja: ja || '',
      keywords: keywords.split(/[、,]/), tags: tags.split(/[、,]/).map(t => t.trim()).filter(Boolean),
    }));
}

// 番号と書き出しが合っているか確かめる。番号が違えば書き出しで探し直し、見つからなければ捨てる
const plain = t => t.normalize('NFKC').replace(/[\s「」『』、。・"']/g, '').toLowerCase();
function findHead(a, heads) {
  const key = plain(a.start).slice(0, 8);
  if (key.length < 4) return null;
  const h = heads[a.no - 1];
  if (h && plain(h.title).startsWith(key)) return h;
  return heads.find(x => plain(x.title).startsWith(key)) || null;
}

// 訳が付いていない英語の見出しを、まとめて日本語にする。訳せなかったものは捨てる
async function translate(picks, ask) {
  const todo = picks.filter(p => p.original && p.title === p.original);
  for (let t = 0; t < TRIES && todo.some(p => p.title === p.original); t++) {
    const rest = todo.filter(p => p.title === p.original);
    try {
      const text = await ask(`次の英語のニュース見出しを、自然な日本語の短い見出しに訳してください。「番号|訳」の形で、全件を1行ずつ書く。説明は書かない。\n\n${rest.map((p, i) => `${i + 1}. ${p.original}`).join('\n')}`, 0.2 * t, 3000);
      for (const m of text.matchAll(/^\s*(\d+)\s*\|\s*(.+)$/gm)) {
        if (rest[m[1] - 1] && /[ぁ-んァ-ヶ一-龠]/.test(m[2])) rest[m[1] - 1].title = S.cleanTitle(m[2].replace(/\|.*$/, ''));
      }
    } catch (e) { console.log(`訳：${t + 1}回目 失敗 ${e.message.slice(0, 150)}`); }
  }
  return picks.filter(p => p.title !== p.original);
}

// 2段目：全部の候補を並べて見直し、同じ出来事をまとめ、点数を付け直す
function checkPrompt(picks) {
  return `あなたは年表の編集者です。下は、ある日のニュースから選んだ年表の候補です。1件ずつ確かめ、全件について「番号|同じ番号|起きた|点数|国」の形で1行ずつ書いてください。説明は書かない。
- 同じ番号：同じ出来事を伝える見出しが、自分より前にあれば、その一番小さい番号。無ければ自分の番号。
  例：「キューバ外相、米との断交を表明」と「キューバ、米国との外交関係を断絶」は同じ。「植松死刑囚の死刑執行」と「死刑執行に被害者の支援者ら思い」も同じ。
  違う国や人の反応（ロシアが非難、高市首相が発言）は別の出来事とする。
- 起きた：実際に起きた出来事なら 1。解説、分析、予想、体験談、心境を語る記事、一般論、宣伝なら 0。
- 点数：10年後、50年後に「この日何があったか」を知るために参照される価値を1〜10の整数で。10は歴史に残る出来事、7は年末の十大ニュースの候補、5はその日の主なニュース、3は小さな話題。候補どうしを比べて差を付ける。
- 国：その出来事の主役の国。日本、米国、その他 のどれか（米国の選挙は米国、イランと米国の戦争は米国、日本の政府や企業や人が主役のときだけ日本）
例：5|2|1|6|米国

${picks.map((p, i) => `${i + 1}. ${p.title}`).join('\n')}`;
}
function applyCheck(picks, text) {
  const by = new Map([...text.matchAll(/^\s*(\d+)\s*\|\s*(\d+)\s*\|\s*([01])\s*\|\s*(\d+)\s*\|\s*(日本|米国|その他)/gm)].map(m => [+m[1], { same: +m[2], ok: m[3] === '1', score: +m[4], area: m[5] }]));
  if (by.size < picks.length * 0.8) throw new Error(`見直しの答えが足りない（${by.size}/${picks.length}）`);
  return picks.map((p, i) => {
    const a = by.get(i + 1);
    const same = a && a.same >= 1 && a.same <= i + 1 ? a.same : i + 1;
    if (!a) return { drop: true };
    const tags = p.tags.filter(t => t !== '日本' && t !== '令和');
    if (a.area === '日本') { tags.unshift('日本'); tags.push('令和'); }
    // 芸能・スポーツは数が少ないので、出来事らしくないものも点数を下げて予備に残す
    const spare = !a.ok && S.isEnter(p);
    return { ...p, tags, area: a.area, event: `#${same}`, score: spare ? Math.min(a.score, 2) : a.score, drop: !a.ok && !spare };
  }).filter(p => !p.drop);
}

// AIの答えを元の見出しに結び付ける。番号が無いものは捨てる
function toPicks(answer, heads) {
  const map = new Map();
  for (const a of answer) {
    const h = findHead(a, heads);
    if (!h || map.has(h.title)) continue;
    const english = !/[ぁ-んァ-ヶ一-龠]/.test(h.title);
    const tags = (a.tags || []).slice(0, 4);
    map.set(h.title, {
      ...h, ...(english && { title: S.cleanTitle(a.ja || '') || h.title, original: h.title }), area: a.area, genre: S.isMarket(h.title) ? '金融' : a.genre, score: +a.score || 0, tags,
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
  const heads = data.heads.filter(h => !recent.includes(h.title));
  if (heads.length < S.RULES.min) throw new Error(`${data.day} の見出しが足りない（${heads.length}件）`);
  console.log(`== ${data.day}: 素材${data.heads.length}件 → 候補${heads.length}件`);
  const fixed = S.marketRows(data.market, data.prev).filter(r => !recent.includes(r.title)).slice(0, 3);

  // 1段目：小分けにして候補を挙げる。失敗した組はやり直し、だめなら飛ばす
  const answers = [];
  const isJa = h => /[ぁ-んァ-ヶ一-龠]/.test(h.title);
  const parts = [heads.filter(isJa), heads.filter(h => !isJa(h))]   // 日本語と英語は分けて見せる
    .flatMap(list => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK)));
  for (const [i, part] of parts.entries()) {
    for (let t = 0; t < TRIES; t++) {
      try {
        const text = await ask(prompt(part, recent, !isJa(part[0])), 0.2 + t * 0.2, 3000);
        const got = toPicks(parseLines(text, PER_CHUNK), part);
        if (!got.length) throw new Error('読める答えがない：' + text.slice(0, 120).replace(/\n/g, ' / '));
        answers.push(...got);
        break;
      } catch (e) { console.log(`${i + 1}組目（${part.length}件）：${t + 1}回目 失敗 ${e.message.slice(0, 150)}`); }
    }
  }
  const seen = new Set();
  const picks = (await translate(answers, ask)).filter(p => !seen.has(p.title) && seen.add(p.title));
  if (picks.length < S.RULES.min) throw new Error(`候補が足りない（${picks.length}件）`);

  // 2段目：見直して選ぶ
  let best = null, lastError = null, checked = [];
  for (let i = 0; i < TRIES; i++) {
    try {
      const c = applyCheck(picks, await ask(checkPrompt(picks), i * 0.2, 4000));
      const out = S.choose(c.filter(p => p.genre !== '金融'));
      const ng = S.shortage(out);
      console.log(`見直し${i + 1}回目：候補${picks.length}件 → ${c.length}件 → 採用${out.length}件${ng.length ? '（不足 ' + ng.join('、') + '）' : ''}`);
      if (!best || ng.length < best.ng.length || (ng.length === best.ng.length && out.length > best.out.length)) { best = { out, ng }; checked = c; }
      if (!ng.length) break;
    } catch (e) { lastError = e; console.log(`見直し${i + 1}回目：失敗 ${e.message.slice(0, 200)}`); }
  }
  if (!best || !best.out.length) throw lastError || new Error('1件も選べなかった');
  if (best.ng.length) console.log(`::warning::${data.day} 件数が足りないまま保存：${best.ng.join('、')}`);

  const rows = best.out;

  const finance = [...fixed, ...S.chooseFinance(checked.filter(p => p.genre === '金融'), fixed)];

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
module.exports = { collect, toPicks, parseLines, applyCheck, loadDay };
