/**
 * 相关阅读：标题的 TF-IDF 向量 + IDF 加权余弦相似度。
 *
 * 规则与网站 assets/js/app.js 的 titleTokens / getTitleIndex / titleSimilarity 一致。
 */

/**
 * 标题切词：英文按单词，中文按二元字组。
 * @param {string} title 标题
 * @returns {Array<string>} 词元
 */
function titleTokens(title) {
  const raw = String(title || '').toLowerCase();
  const tokens = [];
  const words = raw.match(/[a-z][a-z0-9]{1,}/g);
  if (words) {
    for (let i = 0; i < words.length; i++) tokens.push(words[i]);
  }
  const chunks = raw.split(/[^一-龥]+/);
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    if (!c) continue;
    if (c.length === 1) { tokens.push(c); continue; }
    for (let j = 0; j + 1 < c.length; j++) tokens.push(c.slice(j, j + 2));
  }
  return tokens;
}

/** 本身没有检索价值的标题（各期导语、声明之类），做推荐时要压下去。 */
const NOISE_TITLES = ['本期导读', '本期要目', '本期重点推荐', '网站声明', '目录', '征稿启事'];

/**
 * 判断是不是噪声标题。
 * @param {string} title 标题
 * @returns {boolean}
 */
function isNoiseTitle(title) {
  const s = String(title || '').replace(/[\s　 ]+/g, '');
  return NOISE_TITLES.indexOf(s) >= 0;
}

/**
 * 建标题的 TF-IDF 向量索引。
 * @param {Array} meta 该刊目录
 * @returns {object} {vecs, norms, cards}
 */
function buildTitleIndex(meta) {
  const list = meta || [];
  const N = list.length;
  const df = Object.create(null);
  const vecs = new Array(N);
  const cards = new Array(N);
  for (let i = 0; i < N; i++) {
    const toks = titleTokens(list[i].t);
    const tf = Object.create(null);
    for (let j = 0; j < toks.length; j++) tf[toks[j]] = (tf[toks[j]] || 0) + 1;
    vecs[i] = tf;
    cards[i] = toks.length;
    for (const tk in tf) df[tk] = (df[tk] || 0) + 1;
  }
  const idf = Object.create(null);
  for (const tk in df) idf[tk] = Math.log(1 + N / df[tk]);
  const norms = new Array(N);
  for (let i = 0; i < N; i++) {
    const tf = vecs[i];
    let sum = 0;
    for (const tk in tf) {
      const w = (1 + Math.log(tf[tk])) * idf[tk];
      tf[tk] = w;
      sum += w * w;
    }
    norms[i] = Math.sqrt(sum) || 1;
  }
  return { vecs: vecs, norms: norms, cards: cards };
}

/**
 * IDF 加权余弦相似度。
 * @param {object} idx 标题索引
 * @param {number} i 第一篇下标
 * @param {number} j 第二篇下标
 * @returns {number} 0~1
 */
function titleSimilarity(idx, i, j) {
  const A = idx.vecs[i];
  const B = idx.vecs[j];
  if (!A || !B) return 0;
  const smallIsA = idx.cards[i] <= idx.cards[j];
  const small = smallIsA ? A : B;
  const large = smallIsA ? B : A;
  let dot = 0;
  for (const tk in small) {
    const v = large[tk];
    if (v !== undefined) dot += small[tk] * v;
  }
  return dot / (idx.norms[i] * idx.norms[j]);
}

/**
 * 找相关阅读。
 *
 * @param {Array} meta 该刊目录
 * @param {number} pos 当前文章在目录中的下标
 * @param {number} limit 取几条
 * @returns {Array} [{article, score}]
 */
function findRelated(meta, pos, limit) {
  const list = meta || [];
  if (pos < 0 || pos >= list.length) return [];
  const idx = buildTitleIndex(list);
  const scored = [];
  const cur = list[pos];
  const curSec = String(cur.s || '').replace(/\s+/g, '') || '未分栏目';
  for (let i = 0; i < list.length; i++) {
    if (i === pos) continue;
    if (isNoiseTitle(list[i].t)) continue;
    const sim = titleSimilarity(idx, pos, i);
    if (sim <= 0) continue;
    const a = list[i];
    let score = sim * 10;
    if (curSec !== '未分栏目' && (String(a.s || '').replace(/\s+/g, '') || '未分栏目') === curSec) score += 0.3;
    if (cur.a && a.a === cur.a) score += 0.25;
    if (a.y === cur.y && a.i === cur.i) score += 0.2;
    else if (a.y === cur.y) score += 0.1;
    scored.push({ article: a, score: score });
  }
  scored.sort((a, b) => b.score - a.score);
  const picks = scored.slice(0, limit || 3);
  if (picks.length < (limit || 3) && curSec !== '未分栏目') {
    const used = new Set(picks.map((p) => p.article.u));
    for (let i = 0; i < list.length && picks.length < (limit || 3); i++) {
      const a = list[i];
      if (i === pos || used.has(a.u)) continue;
      if ((String(a.s || '').replace(/\s+/g, '') || '未分栏目') !== curSec) continue;
      used.add(a.u);
      picks.push({ article: a, score: 0 });
    }
  }
  return picks;
}

module.exports = {
  NOISE_TITLES,
  titleTokens,
  isNoiseTitle,
  buildTitleIndex,
  titleSimilarity,
  findRelated,
};
