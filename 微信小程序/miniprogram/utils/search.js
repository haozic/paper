/**
 * 检索内核。
 *
 * 与网站 assets/js/app.js 的检索部分口径一致：
 *   - 跨刊检索只匹配标题（不含作者与板块），结果按刊物分组、组内新 → 旧；
 *   - 单刊检索的「仅标题」实为「标题 + 作者 + 板块」三者任一命中，
 *     所以跨刊命中项必然出现在单刊同词结果中，跨刊结果是单刊结果的子集；
 *   - 正文搜索默认不跑，必须显式触发，且由近及远渐进加载，跑完可续跑更早年份。
 */

const { MAGAZINES, MAGAZINE_ORDER, BODY_YEAR_SPAN } = require('./config.js');
const net = require('./net.js');

/** 线上跨刊标题索引的路径。 */
const INDEX_PATH = 'data/search_index.json';

/** 已加载的索引。 */
let indexCache = null;

/**
 * 读包内索引快照。
 * @returns {object|null} {cols, rows}
 */
function loadSnapshot() {
  try {
    // 字面量 require：编译器能静态看到依赖，不会报「动态依赖」警告
    const snap = require('../data/mini_index.json');
    if (snap && Array.isArray(snap.rows) && Array.isArray(snap.cols)) return snap;
  } catch (e) {
    // 包内没有快照也不影响，只是首次检索要多下一次
  }
  return null;
}

/**
 * 只保留小程序收录的三刊。
 * @param {object} index {cols, rows}
 * @returns {object} {cols, rows}
 */
function filterMagazines(index) {
  const rows = [];
  for (let i = 0; i < index.rows.length; i++) {
    const row = index.rows[i];
    if (!row || row.length < 5) continue;
    if (MAGAZINE_ORDER.indexOf(row[0]) >= 0) rows.push(row);
  }
  return { cols: index.cols, rows: rows };
}

/**
 * 载入跨刊标题索引。
 *
 * 优先用本地缓存（带 ETag 校验，服务端回 304 时不传正文）；
 * 本地没有时先用包内快照顶上，再在后台校验线上是否已更新。
 *
 * @returns {Promise<object>} {cols, rows}
 */
async function loadIndex() {
  if (indexCache) return indexCache;
  const snapshot = loadSnapshot();
  try {
    const res = await net.getJSON(INDEX_PATH, { timeout: 30000 });
    const full = filterMagazines(res.data);
    indexCache = full;
    return full;
  } catch (e) {
    if (snapshot) {
      indexCache = snapshot;
      return snapshot;
    }
    throw e;
  }
}

/**
 * 校验线上索引是否已更新（首页启动时跑一次）。
 * @returns {Promise<boolean>} true 表示线上有更新，需要重新拉取
 */
async function checkIndexUpdate() {
  try {
    return await net.isRemoteNewer(INDEX_PATH);
  } catch (e) {
    return false;
  }
}

/**
 * 跨刊标题检索：只匹配标题。
 * @param {object} index {cols, rows}
 * @param {string} query 查询词
 * @returns {Array} [{m, y, i, t, u}]
 */
function searchTitles(index, query) {
  const out = [];
  if (!index || !index.rows) return out;
  const q = String(query || '').trim().toLowerCase();
  if (!q) return out;
  for (let i = 0; i < index.rows.length; i++) {
    const row = index.rows[i];
    if (!row || row.length < 4) continue;
    if (String(row[3]).toLowerCase().indexOf(q) >= 0) {
      out.push({ m: row[0], y: row[1], i: row[2], t: row[3], u: row[4] });
    }
  }
  return out;
}

/**
 * 把跨刊命中切成组：{mag, name, count, items}。
 * @param {Array} results 命中列表
 * @returns {Array} 分组
 */
function groupCrossMagResults(results) {
  const groups = [];
  let cur = null;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (!cur || cur.mag !== r.m) {
      const conf = MAGAZINES[r.m];
      cur = { mag: r.m, name: conf ? conf.name : r.m, count: 0, items: [] };
      groups.push(cur);
    }
    cur.count++;
    cur.items.push(r);
  }
  return groups;
}

/**
 * 单刊检索的「仅标题」：标题 + 作者 + 板块任一命中。
 * @param {Array} meta 该刊目录
 * @param {string} query 查询词（小写）
 * @returns {Array} 命中条目
 */
function searchMeta(meta, query) {
  const out = [];
  const q = String(query || '').trim().toLowerCase();
  if (!q || !meta) return out;
  for (let i = 0; i < meta.length; i++) {
    const a = meta[i];
    if (!a) continue;
    const text = ((a.t || '') + ' ' + (a.a || '') + ' ' + (a.s || '')).toLowerCase();
    if (text.indexOf(q) >= 0) out.push(a);
  }
  return out;
}

/**
 * 把目录按年、期、板块整理成目录树。
 * @param {Array} meta 该刊目录
 * @returns {Array} [{year, issueCount, total, issues: [{issue, total, sections: [{name, items}]}]}]
 */
function buildCatalog(meta) {
  const byYear = {};
  const order = [];
  for (let i = 0; i < (meta || []).length; i++) {
    const a = meta[i];
    if (!a) continue;
    const y = a.y;
    if (!byYear[y]) {
      byYear[y] = {};
      order.push(y);
    }
    const iKey = a.i;
    if (!byYear[y][iKey]) byYear[y][iKey] = {};
    const sec = normalizeSection(a.s);
    if (!byYear[y][iKey][sec]) byYear[y][iKey][sec] = [];
    byYear[y][iKey][sec].push(a);
  }
  order.sort((x, y2) => y2 - x);
  const years = [];
  order.forEach((y) => {
    const issueKeys = Object.keys(byYear[y]).sort((x, y2) => parseInt(y2, 10) - parseInt(x, 10));
    const issues = [];
    issueKeys.forEach((ik) => {
      const secs = byYear[y][ik];
      const secNames = Object.keys(secs);
      let total = 0;
      const sections = [];
      secNames.forEach((sn) => {
        total += secs[sn].length;
        sections.push({ name: sn, items: secs[sn] });
      });
      issues.push({ issue: parseInt(ik, 10), total: total, sections: sections });
    });
    let total = 0;
    issues.forEach((it) => { total += it.total; });
    years.push({ year: y, issues: issues, total: total, issueCount: issues.length });
  });
  return years;
}

/**
 * 板块名归一化。
 *
 * 抓取时同一个板块可能写成三种样子：「目 录」（全角空格）、「目 录」（半角空格）、
 * 「目 录」（不换行空格），页面里会渲染成三个重复的板块卡片；
 * 另有一批文章根本没抓到板块名（空字符串），会渲染成一个没有名字的空白卡片。
 *
 * @param {string} name 原始板块名
 * @returns {string} 归一化后的名字
 */
function normalizeSection(name) {
  const s = String(name == null ? '' : name).replace(/\s+/g, '');
  return s || '未分栏目';
}

/**
 * 列出有正文的期次，按（年降、期降）排。
 * @param {Array} meta 该刊目录
 * @returns {Array} [{y, i, count}]
 */
function listBodyIssues(meta) {
  const byIssue = {};
  for (let i = 0; i < (meta || []).length; i++) {
    const a = meta[i];
    if (!a || !a.h) continue;
    const k = a.y + '-' + a.i;
    if (!byIssue[k]) byIssue[k] = { y: a.y, i: a.i, count: 0 };
    byIssue[k].count++;
  }
  const list = Object.keys(byIssue).map((k) => byIssue[k]);
  list.sort((a, b) => (b.y - a.y) || (b.i - a.i));
  return list;
}

/**
 * 正文搜索窗口：从已按（年降、期降）排的期次表里取最新年份起的 yearSpan 年。
 * 基准是期次表里最大的年份，不读本机时间。
 *
 * @param {Array} issues 期次表
 * @param {number} yearSpan 跨几年
 * @returns {Array} 窗口内的期次
 */
function pickBodyWindow(issues, yearSpan) {
  if (!issues || !issues.length) return [];
  const span = yearSpan || 1;
  const maxYear = issues[0].y;
  const minYear = maxYear - span + 1;
  return issues.filter((it) => it.y >= minYear);
}

/** 每期正文的实测均值（字节），用于下载前告知预计流量。与网站一致。 */
const BODY_AVG_BYTES = { qs: 241619, hqwg: 176044, djyj: 198248 };

/**
 * 估算下载量。
 * @param {string} mag 刊物代号
 * @param {Array} issues 期次表
 * @returns {number} 字节数
 */
function estimateBodyBytes(mag, issues) {
  const avg = BODY_AVG_BYTES[mag] || 0;
  return (issues ? issues.length : 0) * avg;
}

/**
 * 取某期的正文分片。
 * @param {string} mag 刊物代号
 * @param {number} year 年
 * @param {number} issue 期
 * @returns {Promise<object>} {url: 正文}
 */
async function loadIssueShard(mag, year, issue) {
  const conf = MAGAZINES[mag];
  if (!conf) throw new Error('未知刊物');
  const path = conf.issuesBase + '/' + year + '-' + issue + '.json';
  const res = await net.getJSON(path, { timeout: 30000 });
  return res.data;
}

module.exports = {
  INDEX_PATH,
  BODY_AVG_BYTES,
  loadIndex,
  loadSnapshot,
  checkIndexUpdate,
  searchTitles,
  groupCrossMagResults,
  searchMeta,
  buildCatalog,
  normalizeSection,
  listBodyIssues,
  pickBodyWindow,
  estimateBodyBytes,
  loadIssueShard,
};
