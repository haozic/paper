'use strict';
/**
 * 微信小程序运行时体检。
 *
 * 用一套 wx 桩（request 指向仓库里的真实数据文件、storage 与文件系统走内存）
 * 驱动小程序真正的页面与工具代码，验证行为而不是只看结构。
 *
 * 数据优先从仓库的 data/ 目录读（离线可跑、结果确定），
 * 本地没有的路径再回落到线上 https://paper.zhouhao.cn。
 *
 * 用法：node scripts/check_mini_runtime.js
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MINI = path.resolve(__dirname, '..', 'miniprogram');   // 小程序工程根
const REPO = path.resolve(MINI, '..', '..');                 // 仓库根目录
const HOST = 'https://paper.zhouhao.cn/';

/* ===== 断言 ===== */

let passed = 0;
const failures = [];

function ok(name, cond, detail) {
  if (cond) {
    passed++;
    console.log('  OK   ' + name + (detail ? '（' + detail + '）' : ''));
  } else {
    failures.push(name + (detail ? '（' + detail + '）' : ''));
    console.log('  FAIL ' + name + (detail ? '（' + detail + '）' : ''));
  }
}

function eq(name, actual, expected) {
  ok(name, actual === expected, '实际 ' + JSON.stringify(actual) + '，期望 ' + JSON.stringify(expected));
}

/* ===== wx 桩 ===== */

const storage = new Map();
const files = new Map();
let failRename = false;
let quotaFailure = false;
const requestLog = [];
const conditionalRequests = [];

function localFile(rel) {
  const full = path.join(REPO, rel);
  try {
    if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
  } catch (e) { /* 忽略 */ }
  return null;
}

function etagOf(buf) {
  return '"' + crypto.createHash('sha1').update(buf).digest('hex') + '"';
}

function serveLocal(rel, opts) {
  const full = localFile(rel);
  if (!full) return false;
  const buf = fs.readFileSync(full);
  const etag = etagOf(buf);
  const header = { ETag: etag };
  if (opts.method === 'HEAD') {
    opts.success({ statusCode: 200, header: header, data: '' });
    return true;
  }
  if (opts.header && opts.header['If-None-Match'] === etag) {
    opts.success({ statusCode: 304, header: header, data: '' });
    return true;
  }
  opts.success({ statusCode: 200, header: header, data: buf.toString('utf8') });
  return true;
}

const wxMock = {
  showActionSheet({success}) { if (success) success({tapIndex:0}); },
  env: { USER_DATA_PATH: '/mock/user_data' },
  getStorageSync(key) { return storage.has(key) ? storage.get(key) : ''; },
  setStorageSync(key, value) { storage.set(key, value); },
  removeStorageSync(key) { storage.delete(key); },
  getFileSystemManager() {
    return {
      mkdirSync() {},
      writeFileSync(p, data) { if (quotaFailure) { quotaFailure = false; throw new Error("ENOSPC"); } files.set(p, { content: String(data), mtime: Date.now() }); },
      readFileSync(p) {
        const f = files.get(p);
        if (!f) throw new Error('ENOENT: ' + p);
        return f.content;
      },
      accessSync(p) { if (!files.has(p)) throw new Error('ENOENT: ' + p); },
      statSync(p) {
        const f = files.get(p);
        if (!f) throw new Error('ENOENT: ' + p);
        return { mtimeMs: f.mtime, lastModifiedTime: f.mtime };
      },
      readdirSync(p) {
        return Array.from(files.keys())
          .filter((k) => k.indexOf(p + '/') === 0)
          .map((k) => k.slice(p.length + 1));
      },
      renameSync(src, dst) { if (failRename) throw new Error("write interrupted"); files.set(dst, files.get(src)); files.delete(src); },
      unlinkSync(p) { files.delete(p); },
    };
  },
  request(opts) {
    requestLog.push(opts.url);
    if (opts.header && opts.header['If-None-Match']) conditionalRequests.push(opts.header['If-None-Match']);
    const rel = String(opts.url).replace(HOST, '').split('?')[0];
    setImmediate(() => {
      if (serveLocal(rel, opts)) return;
      // 本地没有就回落到线上
      fetch(opts.url, { method: opts.method || 'GET', headers: opts.header || {} })
        .then(async (res) => {
          const text = (opts.method === 'HEAD') ? '' : await res.text();
          opts.success({
            statusCode: res.status,
            header: Object.fromEntries(res.headers.entries()),
            data: text,
          });
        })
        .catch((err) => {
          if (opts.fail) opts.fail({ errMsg: String(err) });
        });
    });
  },
  setNavigationBarTitle() {},
  showToast() {},
  showModal() {},
  setClipboardData() {},
  stopPullDownRefresh() {},
  pageScrollTo() {},
  showShareMenu() {},
  onNetworkStatusChange() {},
  setBackgroundColor() {},
  setNavigationBarColor() {},
  nextTick(callback) { callback(); },
  getSystemInfoSync() { return { theme: 'light', windowHeight: 667, windowWidth: 375 }; },
  createSelectorQuery() {
    const results = [];
    const query = {
      select() { return query; },
      boundingClientRect() { results.push({ bottom: 1400, height: 1400 }); return query; },
      selectAll() { return { boundingClientRect() { results.push([]); return query; } }; },
      selectViewport() { return query; },
      scrollOffset() { results.push({ scrollTop: 0 }); return query; },
      exec(callback) { if (callback) callback(results); },
    };
    return query;
  },
};

/* ===== 全局 ===== */

global.wx = wxMock;

const appInstance = { globalData: {} };
global.App = function (cfg) {
  Object.assign(appInstance, cfg);
  if (cfg.onLaunch) cfg.onLaunch.call(appInstance);
};
global.getApp = function () { return appInstance; };
global.getCurrentPages = function () { return []; };

let pageConfig = null;
global.Page = function (cfg) { pageConfig = cfg; };

/* ===== 加载模块 ===== */

function loadPage(rel) {
  pageConfig = null;
  const full = path.join(MINI, rel);
  delete require.cache[require.resolve(full)];
  require(full);
  if (!pageConfig) throw new Error('页面没有调用 Page()：' + rel);
  const cfg = pageConfig;
  const page = Object.assign({}, cfg);
  page.data = JSON.parse(JSON.stringify(cfg.data || {}));
  page.setData = function (patch) { for (const [key, value] of Object.entries(patch)) {
    const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.');
    let target = page.data;
    for (const part of parts.slice(0, -1)) target = target[part];
    target[parts[parts.length - 1]] = value;
  } };
  return page;
}

const render = require(path.join(MINI, 'utils', 'render.js'));
const store = require(path.join(MINI, 'utils', 'store.js'));
const search = require(path.join(MINI, 'utils', 'search.js'));
const related = require(path.join(MINI, 'utils', 'related.js'));
const format = require(path.join(MINI, 'utils', 'format.js'));

const tick = () => new Promise((r) => setImmediate(r));

/* ===== 用例 ===== */

async function main() {
  const packs = require(path.join(MINI, 'utils/packs.js'));
  for (const mag of Object.keys(packs.loaders)) {
    packs.loaders[mag] = () => Promise.resolve(require(path.join(MINI, 'packs', mag, 'snapshot.js')));
    const pack = await packs.load(mag);
    const url = Object.keys(pack.bodies)[0];
    const before = requestLog.length;
    const result = await require(path.join(MINI,'utils/net.js')).readArticle(mag, url);
    ok(mag + ' 当期正文直接从分包读取', result.data.body === pack.bodies[url] && requestLog.length === before);
  }
  console.log('========================================================================');
  console.log('微信小程序运行时体检');
  console.log('========================================================================');

  /* ---------- 1. 正文渲染 ---------- */
  console.log('\n[A] 正文渲染与消毒');
  {
    const out = render.renderBody('第一段**粗体**内容\n\n第二段有[链接](https://example.invalid/a)', { title: '', indent: 2 });
    ok('A1 段落拆成 <p>', (out.html.match(/<p/g) || []).length === 2);
    ok('A2 markdown 粗体还原', out.html.indexOf('<strong>粗体</strong>') >= 0);
    ok('A3 markdown 链接还原', out.html.indexOf('<a href="https://example.invalid/a">链接</a>') >= 0);
    ok('A4 首行缩进写进样式', out.html.indexOf('text-indent:2em') >= 0);

    const noIndent = render.renderBody('正文', { title: '', indent: 0 });
    ok('A5 缩进 0 时不写 text-indent', noIndent.html.indexOf('text-indent') < 0);

    const dup = render.renderBody('这是标题\n\n正文段落', { title: '这是标题', indent: 2 });
    ok('A6 首段与标题重复时跳过', (dup.html.match(/<p/g) || []).length === 1, dup.html);

    const evil = render.renderBody('<script>alert(1)</script>\n\n正常段落', { title: '', indent: 2 });
    ok('A7 script 标签被转义', evil.html.indexOf('<script>') < 0 && evil.html.indexOf('&lt;script&gt;') >= 0);

    const centered = render.renderBody('<div style="text-align:center">署名</div>', { title: '', indent: 2 });
    ok('A8 div 的 style 属性保留', centered.html.indexOf('text-align:center') >= 0);

    const js = render.processInline('文字 [x](javascript:alert(1))');
    ok('A9 危险协议不特殊处理但标签不泄漏', js.indexOf('<script') < 0);

    const img = render.processInline('![说明](https://example.invalid/a.jpg)');
    ok('A10 markdown 图片还原成 img', img.indexOf('<img src="https://example.invalid/a.jpg"') >= 0);
    const officialImg = render.processInline('![](http://www.qstheory.cn/a.jpg)');
    ok('A11 求是官网旧图片地址升级为 HTTPS', officialImg.indexOf('src="https://www.qstheory.cn/a.jpg"') >= 0);
    ok('A12 正文图片限制在阅读栏内', officialImg.indexOf('max-width:100%') >= 0);
    const headings = render.renderBody('# 大标题\n\n### 小标题\n\n一、编号标题\n\n正文段落', { indent: 2, headingColor: '#8b0000' });
    ok('A13 大标题使用网页版红色', headings.html.indexOf('color:#8b0000') >= 0);
    ok('A14 小标题保持正文颜色', /class="md-subheading"/.test(headings.html));
    ok('A15 左对齐一级标题只缩进首行', [0, 2].every(i => {
      const html = headings.blocks[i].html;
      return html.includes('text-align:left;text-indent:2em;') && !html.includes('padding-left');
    }));
    const flushHeading = render.renderBody('一、编号标题', { indent: 0 }).html;
    ok('关闭缩进时一级标题各行齐左', flushHeading.includes('text-align:left;') && !/padding-left|text-indent/.test(flushHeading));
    ok('A16 有缩进时正文段距约十二像素', headings.html.indexOf('margin:0 0 .67em') >= 0);
    const center = (label) => '<div style="text-align:center">' + label + '</div>';
    const section = render.renderBody(center('**推动产业向全球价值链中高端迈进**'), {});
    ok('A17 官网居中章标题同字号且不偏移', section.html.includes('md-heading') && section.html.includes('text-align:center') && section.html.includes('font-size:1em') && !section.html.includes('padding-left'));
    ok('一级标题沿用前段段距', section.html.includes('margin:0 0 .5em'));
    const meta = render.renderBody(center('**习近平**') + '\n\n' + center('新华社记者 摄'), { author: '习近平' });
    eq('A18 署名与图注保留对齐', (meta.html.match(/text-align:center/g) || []).length, 2);
    const clipTools = require(path.join(MINI,'utils/excerpts.js'));
    const byline = render.renderBody('<p align="center" style="text-indent:2em">**　杨 耕　**</p>', {author:'杨耕',indent:2}).blocks[0];
    eq('居中署名仅清理两端空格',clipTools.visible(byline),'杨 耕');
    ok('署名划线前后保持居中无缩进', [clipTools.selectionBlocks([byline]).paragraphs.p0,
      clipTools.interactiveParagraph(byline,[{id:'test',paragraphText:'杨 耕',start:0,text:'杨'}])]
      .every(p=>p.style.includes('text-align:center;text-indent:0;')));
    const centeredRuns = render.renderBody(center('**爱国爱家 相亲相爱****向上向善 共建共享**')+'\n\n普通正文。',{indent:2});
    ok('连续加粗仍居中且下一段继续缩进',centeredRuns.blocks[0].html.includes('text-align:center;text-indent:0;') &&
      centeredRuns.blocks[1].html.includes('text-indent:2em'));
    const lead = render.renderBody('（一）加强学习。这里是具体说明。', {});
    ok('A19 编号提要与解释分开', lead.html.includes('加强学习。</strong>这里是具体说明'));

  }

  /* ---------- 2. 工具函数 ---------- */
  console.log('\n[B] 工具函数');
  {
    eq('B1 一期', format.cnIssue(1), '一');
    eq('B2 二十四期', format.cnIssue(24), '二十四');
    eq('B3 超过 24 期原样', format.cnIssue(30), '30');
    eq('B4 期次标签', format.issueLabel(2026, 23), '2026年第二十三期');
    eq('B5 字节数', format.formatBytes(1024 * 1024 * 1.5), '1.5 MB');
    ok('B6 板块名归一化', search.normalizeSection('目 录') === search.normalizeSection('目　录'));
    eq('B7 空板块归入未分栏目', search.normalizeSection(''), '未分栏目');
  }

  /* ---------- 3. 本地存储 ---------- */
  console.log('\n[C] 收藏、阅读设置与阅读进度');
  {
    const art = { url: 'https://example.invalid/x.htm', t: '测试标题', a: '作者', s: '栏目', y: 2026, i: 3, mag: 'qs' };
    ok('C1 初始未收藏', store.isFavorite(art.url) === false);
    eq('C2 收藏后为真', store.toggleFavorite(art), true);
    ok('C3 收藏列表有 1 条', store.getFavorites().length === 1);
    eq('C4 再次切换取消', store.toggleFavorite(art), false);

    store.saveReadingSettings({ fontSize: 23, lineHeight: 1.85, indent: 0, paper: 'warm', theme: 'dark' });
    const s = store.getReadingSettings();
    eq('C5 字号写入', s.fontSize, 23);
    eq('C6 行距写入', s.lineHeight, 1.85);
    eq('C7 缩进写入', s.indent, 0);
    eq('C8 纸张写入', s.paper, 'warm');
    eq('C9 主题写入', s.theme, 'dark');

    store.saveReadPosition('https://example.invalid/x.htm', 0.42);
    const pos = store.getReadPosition('https://example.invalid/x.htm');
    ok('C10 阅读进度写入', pos && Math.abs(pos.ratio - 0.42) < 1e-6);
    store.saveReadPosition('https://example.invalid/x.htm', 2);
    ok('C11 进度被夹在 0~1', store.getReadPosition('https://example.invalid/x.htm').ratio === 1);
    const home = loadPage('pages/index/index.js');
    const row = require(path.join(MINI, 'data/mini_index.js')).rows.find(item => item[0] === 'hqwg');
    store.saveReadPosition(row[4], 0.47);
    home.loadResume();
    eq('C12 旧阅读记录恢复原刊', home.data.resume.mag, 'hqwg');
    eq('C13 未收藏文章恢复标题', home.data.resume.title, row[3]);

  }

  /* ---------- 4. 目录页 ---------- */
  console.log('\n[D] 目录页');
  {
    const catalogMarkup = fs.readFileSync(path.join(MINI, 'pages/catalog/content.wxml'), 'utf8');
    ok('D0 目录文章绑定真实来源 URL', catalogMarkup.includes('data-url="{{art.u}}"'));
    const page = loadPage('pages/catalog/catalog.js');
    const loadingCatalog = page.loadCatalog('qs');
    ok('目录网络请求返回前可点开包内最新一期文章', !page.data.loading && page.data.preview && page.data.years[0].issues[0].sections[0].items[0].u);
    await loadingCatalog;
    eq('D1 求是篇数', page.data.totalArticles, require('../../data/counts.json').qs.articles);
    ok('D2 目录树有年份', page.data.years.length >= 8, page.data.years.length + ' 个年份');
    eq('D3 默认展开第一年', page.data.years[0].open, true);
    eq('D4 默认展开最新一期', page.data.years[0].issues[0].open, true);
    ok('D5 最新期有条目', page.data.years[0].issues[0].total > 0, page.data.years[0].issues[0].total + ' 篇');
    eq('D6 年份从新到旧', page.data.years[0].year > page.data.years[page.data.years.length - 1].year, true);

    // 折叠交互
    const y0 = page.data.years[0].year;
    page.toggleYear({ currentTarget: { dataset: { year: y0 } } });
    eq('D7 再点收起年份', page.data.years[0].open, false);
    page.toggleYear({ currentTarget: { dataset: { year: y0 } } });
    eq('D8 再点展开年份', page.data.years[0].open, true);

    await page.loadCatalog('djyj');
    eq('D9 党建研究篇数（目录文件在 data 根）', page.data.totalArticles, require('../../data/counts.json').djyj.articles);
    await page.loadCatalog('hqwg');
    eq('D10 红旗文稿篇数', page.data.totalArticles, require('../../data/counts.json').hqwg.articles);

    // 目录头部「共 N 篇 · M 期」的 M 必须是全部期次总数，不是年份数；
    // 每个年份标题上的「X 期」也必须来自该年自己的期数。
    await page.loadCatalog('qs');
    eq('D11 求是期数', page.data.totalIssues, require('../../data/counts.json').qs.issues);
    eq('D12 期数不是年份数', page.data.totalIssues === page.data.years.length, false);
    const yearCountsOk = page.data.years.every((y) => y.issueCount === y.issues.length);
    eq('D13 每个年份都带正确的期数', yearCountsOk, true);
    await page.loadCatalog('hqwg');
    eq('D14 红旗文稿期数', page.data.totalIssues, require('../../data/counts.json').hqwg.issues);
    await page.loadCatalog('djyj');
    eq('D15 党建研究期数', page.data.totalIssues, require('../../data/counts.json').djyj.issues);
  }

  /* ---------- 5. 检索 ---------- */
  console.log('\n[E] 检索内核');
  {
    const index = await search.loadIndex();
    eq('E1 索引行数（三刊）', index.rows.length, ['qs','hqwg','djyj'].reduce((sum,key)=>sum+require('../../data/counts.json')[key].articles,0));
    const magSet = Array.from(new Set(index.rows.map((r) => r[0])));
    eq('E2 索引只含三刊', magSet.join(','), 'qs,hqwg,djyj');

    const hits = search.searchTitles(index, '中国');
    ok('E3 标题检索有命中', hits.length > 0, hits.length + ' 篇');
    const groups = search.groupCrossMagResults(hits);
    eq('E4 分组数', groups.length, 3);
    eq('E5 分组顺序是展示顺序', groups.map((g) => g.mag).join(','), 'qs,hqwg,djyj');
    const sum = groups.reduce((n, g) => n + g.count, 0);
    eq('E6 分组计数之和等于命中数', sum, hits.length);
    let ordered = true;
    groups.forEach((g) => {
      for (let i = 1; i < g.items.length; i++) {
        const a = g.items[i - 1];
        const b = g.items[i];
        if (a.y < b.y || (a.y === b.y && a.i < b.i)) ordered = false;
      }
    });
    ok('E7 组内按年降期降', ordered);

    // 子集性质：跨刊命中项必然出现在单刊同词结果里
    let subsetOk = true;
    let subsetChecked = 0;
    for (const word of ['中国', '新质生产力', '党建', '改革', '现代化']) {
      const cross = search.searchTitles(index, word);
      for (const g of search.groupCrossMagResults(cross)) {
        const meta = require(path.join(REPO, g.mag === 'qs' ? 'data/qs/meta.json' : g.mag === 'hqwg' ? 'data/hqwg/meta.json' : 'data/meta.json'));
        const single = new Set(search.searchMeta(meta, word.toLowerCase()).map((a) => a.u));
        for (const it of g.items) {
          subsetChecked++;
          if (!single.has(it.u)) subsetOk = false;
        }
      }
    }
    ok('E8 跨刊命中是单刊结果的子集', subsetOk, '抽样 ' + subsetChecked + ' 条');

    // 正文搜索窗口
    const qsMeta = require(path.join(REPO, 'data/qs/meta.json'));
    const issues = search.listBodyIssues(qsMeta);
    ok('E9 期次表按年降期降', issues[0].y >= issues[issues.length - 1].y);
    const win = search.pickBodyWindow(issues, 3);
    ok('E10 近 3 年窗口不超过 3 个年份', new Set(win.map((i) => i.y)).size <= 3, Array.from(new Set(win.map((i) => i.y))).join(','));
    ok('E11 窗口从最新年份起', win[0].y === issues[0].y);
    // 续跑窗口：从第一个窗口覆盖不到的年份重新起算
    const winMinYear = Math.min.apply(null, win.map((i) => i.y));
    const cut = issues.findIndex((i) => i.y < winMinYear);
    const win2 = search.pickBodyWindow(issues.slice(cut), 3);
    ok('E12 续跑窗口严格更早', win2[0].y < winMinYear, win2[0].y + ' < ' + winMinYear);
    ok('E13 下载量估算为正', search.estimateBodyBytes('qs', win) > 0);
  }

  /* ---------- 6. 检索页 ---------- */
  console.log('\n[F] 检索页');
  {
    const page = loadPage('pages/search/search.js');
    page.onLoad({});
    page.setData({ query: '中国' });
    await page.doSearch();
    ok('F1 跨刊检索出分组', page.data.groups.length === 4, page.data.groups.length + ' 组');
    ok('F1b 每刊先显示至多 6 条', page.data.groups.every((g) => g.items.length <= 6 && g.count >= g.items.length));
    ok('F2 状态行有命中数', page.data.status.indexOf('找到 ') === 0, page.data.status);
    ok('F3 跨刊模式不显示正文按钮', page.data.bodyAction === '');

    // 从跨刊分组进入单刊完整结果
    await page.openGroup({ currentTarget: { dataset: { mag: 'qs' } } });
    eq('F3b 查看全部进入对应刊物', page.data.scope, 'qs');
    ok('F4 单刊出列表', page.data.results.length > 0, page.data.results.length + ' 条');
    ok('F5 单刊结果带期号', page.data.results[0].issueLabel.indexOf('年') >= 0, page.data.results[0].issueLabel);
    ok('F5b 单刊结果从新到旧', page.data.results.every((r, i, rows) => i === 0 || r.year < rows[i - 1].year || (r.year === rows[i - 1].year && r.issue <= rows[i - 1].issue)));
    eq('F6 单刊清掉分组', page.data.groups.length, 0);

    // 分页
    const total = page.data.pageCount;
    page.nextPage();
    eq('F7 翻页生效', page.data.page, 2);
    page.prevPage();
    eq('F8 翻回生效', page.data.page, 1);
    ok('F9 多页时页数大于 1', total > 1, total + ' 页');

    // 正文搜索
    page.setData({ scope: 'qs', match: 'all' });
    await page.doSearch();
    ok('F10 正文模式出现按钮', page.data.bodyAction.indexOf('开始搜正文') === 0, page.data.bodyAction);
    ok('F11 按钮带期数与流量', /期 · 约 .+/.test(page.data.bodyAction), page.data.bodyAction);
    const titleOnly = page.data.results.length;
    await page.startBodySearch();
    ok('F12 正文搜索推进了期数', page.data.bodyDone > 0, page.data.bodyDone + '/' + page.data.bodyTotal + ' 期');
    ok('F13 正文命中不少于标题命中', page.data.results.length >= titleOnly, page.data.results.length + ' ≥ ' + titleOnly);
    ok('F14 跑完出现续跑按钮', page.data.bodyAction.indexOf('继续搜索更早年份') === 0, page.data.bodyAction);
    const initialStatus = page.data.status;
    await page.doSearch();
    eq('同条件重搜保留已加载命中', page.data.status, initialStatus);
    const loader = search.loadIssueShard;
    let failedOnce = false;
    search.loadIssueShard = async (...args) => {
      if (!failedOnce) { failedOnce = true; throw new Error('断网'); }
      return loader(...args);
    };
    const done = page.data.bodyDone;
    await page.startBodySearch();
    ok('F15 续跑从断点继续', page.data.bodyDone > done, done + ' → ' + page.data.bodyDone);

    eq('失败期次未计入搜索完成数', page.bodyCursor - page.data.bodyDone, 1);
    search.loadIssueShard = loader;
    await page.startBodySearch({ currentTarget: { dataset: { retry: '1' } } });
    eq('重试补齐遗漏期次', page.data.bodyDone, page.bodyCursor);
    // 停止
    page.setData({ bodyRunning: true });
    page.stopBodySearch();
    eq('F16 停止后不再运行', page.data.bodyRunning, false);
  }

  /* ---------- 7. 文章页 ---------- */
  console.log('\n[G] 文章页');
  {
    const qsMeta = require(path.join(REPO, 'data/qs/meta.json'));
    const withBody = qsMeta.filter((a) => a.h === 1);
    // 选一篇标题有检索价值的正文（「本期导读」这类噪声标题本来就没有相关阅读）
    const target = withBody.filter((a) => !related.isNoiseTitle(a.t))[0];
    const page = loadPage('pages/article/article.js');
    page.onLoad({ mag: 'qs', url: encodeURIComponent(target.u) });
    await page.loadArticle();
    eq('G1 标题', page.data.article.t, target.t);
    ok('G2 正文渲染出段落', page.data.blocks.some((b) => b.html.includes('<p')));
    ok('G3 字数统计为正', page.data.words > 0, page.data.words + ' 字');
    ok('G4 有期号', page.data.issueLabel.indexOf('年') >= 0, page.data.issueLabel);
    ok('G4b 刊期与作者在同一元信息区', page.data.metaText.indexOf(page.data.issueLabel) === 0 && (!target.a || page.data.metaText.indexOf(target.a) >= 0));
    eq('G4c 正文载入完成后隐藏加载提示', page.data.showLoadingHint, false);
    await page.neighborsReady;
    ok('G5 有上一篇', page.data.prevUrl !== '', page.data.prevTitle);
    ok('G6 有下一篇', page.data.nextUrl !== '', page.data.nextTitle);
    ok('G7 有相关阅读', page.data.related.length > 0, page.data.related.length + ' 条');
    ok('G8 本期目录有文章', page.data.issueArticles.length > 0, page.data.issueArticles.length + ' 篇');
    ok('G9 收藏态正确', page.data.faved === false);

    // 收藏切换
    page.toggleFav();
    eq('G10 收藏后为真', page.data.faved, true);
    ok('G11 收藏落盘', store.isFavorite(target.u));
    page.toggleFav();
    eq('G12 再点取消', page.data.faved, false);

    // 阅读设置生效到正文样式
    store.saveReadingSettings({ fontSize: 26, lineHeight: 1.6, indent: 0, width: 1 });
    page.applySettings();
    ok('G13 字号写进正文样式', page.data.bodyStyle.indexOf('font-size:26px') >= 0, page.data.bodyStyle);
    ok('G14 行距写进正文样式', page.data.bodyStyle.indexOf('line-height:1.6') >= 0);
    // 页宽三档留白，与网页 assets/css/site.css 的 --article-gutter 一致：窄 40px / 标准 18px / 宽 6px
    store.saveReadingSettings({ width: -1 });
    page.applySettings();
    ok('G15 页宽窄档留白 40px', page.data.bodyStyle.indexOf('padding-left:40px') >= 0 && page.data.bodyStyle.indexOf('padding-right:40px') >= 0, page.data.bodyStyle);
    store.saveReadingSettings({ width: 0 });
    page.applySettings();
    ok('G15b 页宽标准档留白 18px', page.data.bodyStyle.indexOf('padding-left:18px') >= 0 && page.data.bodyStyle.indexOf('padding-right:18px') >= 0, page.data.bodyStyle);
    store.saveReadingSettings({ width: 1 });
    page.applySettings();
    ok('G15c 页宽宽档留白 6px', page.data.bodyStyle.indexOf('padding-left:6px') >= 0 && page.data.bodyStyle.indexOf('padding-right:6px') >= 0, page.data.bodyStyle);
    ok('G16 缩进变化会重渲染正文', page.data.blocks.every((b) => !b.html.includes('text-indent')));
    for (const src of page.pendingImages || []) page.imageSettled({ currentTarget: { dataset: { src } } });
    page.contentHeight = 1400;
    page.updateProgress(366);
    eq('G17 正文中段进度', page.data.progress, 49);
    page.updateProgress(732);
    eq('G18 正文未到终点不显示 100%', page.data.progress, 99);
    page.updateProgress(733);
    eq('G19 正文到终点显示 100%', page.data.progress, 100);
  }

  /* ---------- 8. 相关阅读 ---------- */
  console.log('\n[H] 相关阅读');
  {
    const qsMeta = require(path.join(REPO, 'data/qs/meta.json'));
    const pos = qsMeta.findIndex((a) => a.t && a.t.indexOf('中国') >= 0);
    const list = related.findRelated(qsMeta, pos, 5);
    ok('H1 能找到相关文章', list.length > 0, list.length + ' 条');
    ok('H2 相关文章不包含自己', list.every((r) => r.article.u !== qsMeta[pos].u));
    let desc = true;
    for (let i = 1; i < list.length; i++) {
      if (list[i].score > list[i - 1].score) desc = false;
    }
    ok('H3 相似度降序', desc);
    ok('H4 噪声标题被压下去', list.every((r) => !related.isNoiseTitle(r.article.t)));
  }

  /* ---------- 9. 缓存与 ETag ---------- */
  console.log('\n[I] 缓存与 ETag');
  {
    const net = require(path.join(MINI, 'utils', 'net.js'));
    // 清掉本地副本，确保这一段测的是「首次取数」而不是命中前面的缓存
    files.clear();
    storage.delete('djyj_etags');
    const before = requestLog.length;
    const r1 = await net.getJSON('data/qs/meta.json');
    ok('I1 首次取数走网络', r1.fromCache === false);
    const r2 = await net.getJSON('data/qs/meta.json');
    ok('I2 二次取数命中 ETag（不重下正文）', r2.fromCache === true);
    ok('I3 二次取数内容一致', JSON.stringify(r1.data) === JSON.stringify(r2.data));
    // 第二次是条件请求（带 If-None-Match），服务端回 304 不传正文
    ok('I4 第二次发的是条件请求', requestLog.length - before === 2, (requestLog.length - before) + ' 次');
    ok('I5 条件请求带了 ETag', conditionalRequests.length > 0, conditionalRequests.length + ' 次');
    const originalRequest = wxMock.request;
    try {
      wxMock.request = opts => opts.success({ statusCode: 200, data: '{bad', header: {} });
      const fallback = await net.getJSON('data/qs/meta.json');
      ok('I6 异常响应回退有效缓存', fallback.stale && fallback.error instanceof SyntaxError && Array.isArray(fallback.data));
    } finally {
      wxMock.request = originalRequest;
    }

  }

  /* ---------- 10. 封面首次下载与永久缓存 ---------- */
  console.log('\n[J] 封面远程缓存');
  {
    const covers = require(path.join(MINI, 'utils', 'covers.js'));
    storage.delete('magazine_covers_v1');
    let downloads = 0;
    const urls = [];
    wxMock.downloadFile = (opts) => {
      downloads++;
      urls.push(opts.url);
      setImmediate(() => opts.success({ statusCode: 200, tempFilePath: '/mock/tmp/' + path.basename(opts.url) }));
    };
    wxMock.saveFile = (opts) => {
      const savedFilePath = '/mock/saved/' + path.basename(opts.tempFilePath);
      files.set(savedFilePath, { content: 'cover', mtime: Date.now() });
      setImmediate(() => opts.success({ savedFilePath: savedFilePath }));
    };
    const ready = {};
    await covers.ensure((key, file) => { ready[key] = file; });
    eq('J1 首次只下载三张封面', downloads, 3);
    ok('J2 下载地址来自网站', urls.every((u) => u.indexOf(HOST + 'assets/img/cover_') === 0));
    eq('J3 三张封面均有本地缓存', Object.keys(covers.getCached()).length, 3);
    eq('J4 首页可使用下载后的路径', Object.keys(ready).length, 3);
    await covers.ensure();
    eq('J5 再次进入不重复下载', downloads, 3);
    const previous = wx.getStorageSync('reader_issue_state');
    const issues = require(path.join(MINI,'utils/issue-state.js'));
    issues.update({qs:{latest:[2026,23],version:'one',cover:'newpic'}});
    await Promise.all([covers.ensure(null,['qs']),covers.ensure(null,['qs'])]);
    eq('首页与目录共用同一次新版图片下载',downloads,4);
    ok('封面带内容版本',urls[3].endsWith('?v=newpic'));
    issues.update({qs:{latest:[2026,23],version:'two',cover:'newpic'}});
    await covers.ensure(null,['qs']);
    eq('仅修订文章不重复下载封面',downloads,4);
    wx.setStorageSync('reader_issue_state',previous || {});
    covers.clear();
    eq('J6 清除缓存后封面记录为空', Object.keys(covers.getCached()).length, 0);
  }

  /* ---------- 11. 首页刊期计数 ---------- */
  console.log('\n[K] 首页刊期计数');
  {
    const page = loadPage('pages/index/index.js');
    page.covers = {};
    page.loadData();
    for (let i = 0; i < 5; i++) await tick();
    const mags = page.data.magazines;
    const paper = require(path.join(MINI, 'utils/studytimes.js'));
    const summary = (await paper.catalog()).data;
    ok('学习时报包含2020年以来的出版日', summary.issues >= 1070 && summary.months['2020-01'].length);
    const newest = Object.keys(summary.months).sort().pop();
    for (const date of ['2020-01-01', summary.months[newest][0].date]) {
      const issue = (await paper.day(date)).data;
      const sample = issue.articles.find(a => a.h);
      const reader = await paper.read(sample.u);
      ok('学习时报分享链接回到原文 ' + date, reader.data.body === issue.bodies[sample.u]);
      eq('报纸期次映射到出版日 ' + date, paper.issueDate(sample.y, sample.i), date);
      ok('目录与文章可离线复用 ' + date, reader.neighbors.length === issue.articles.length);
    }
    const paperCatalog = loadPage('pages/catalog/catalog.js');
    paperCatalog.setData({mag:'studytimes'});
    await paperCatalog.loadCatalog('studytimes');
    ok('学习时报默认打开最新一期并按版面展示', paperCatalog.data.date === summary.months[newest][0].date && paperCatalog.data.sections.length >= 4);
    const searchPage = loadPage('pages/search/search.js');
    searchPage.onLoad({mag:'studytimes'});
    searchPage.setData({query:'学习'});
    await searchPage.doSearch();
    const firstHit = searchPage.data.results[0];
    ok('报纸标题搜索日期可读', !!firstHit && firstHit.issueLabel.includes('月') && firstHit.titleParts.some(part => part.hit));
    searchPage.onReachBottom();
    eq('触底继续追加报刊结果', searchPage.data.results.length, 40);
    searchPage.jumpPage({detail:{value:'3'}});
    eq('跳页只展示目标页', searchPage.data.results.length, 20);
    const autoPage = loadPage('pages/catalog/catalog.js');
    await autoPage.loadCatalog('qs');
    const year = autoPage.data.years[0];
    const id = 'edition-' + year.year + '-' + year.issues[1].issue;
    autoPage.createSelectorQuery = () => ({selectAll:() => ({
      boundingClientRect:callback => ({exec:() => callback([{id,top:320}])}),
    })});
    autoPage.manualClosed.add(id);
    autoPage.autoExpand(50);
    ok('自动展开尊重手动收起', !year.issues[1].open);
    autoPage.manualClosed.clear();
    autoPage.autoExpand(100);
    ok('向下滚动展开进入视口的刊期', year.issues[1].open && year.issues[1].sections.length > 0);
    const native = loadPage('pages/article/article.js');
    native.setData({nativeSelection:true,mag:'qs',url:'https://example.com/test',article:{t:'选择测试'}});
    native.cleanBlocks = [{id:0,html:'<p>首段内容</p>'},{id:1,html:'<p>下一段</p>'}];
    native.nativeSelectionChanged({detail:{firstNodeId:'native-p-0',lastNodeId:'native-p-1',
      firstOffset:2,lastOffset:2,selectedString:'内容\n下一',firstRangeRect:{left:20,top:100,width:40,height:20}}});
    eq('原生选区跨段分享选中文字', native.onShareAppMessage().title, '内容 下一');
    native.endSelection();
    const history = require(path.join(MINI, 'utils/history.js'));
    const clock = Date.now;
    let now = new Date().setHours(11, 0, 0, 0);
    const articlePage = {};
    try {
      Date.now = () => now;
      history.resume(articlePage);
      history.open(articlePage, 'studytimes', {u:'https://test.invalid/history',t:'计时测试'});
      now += 180000;
      history.pause(articlePage);
      now += 300000;
      history.resume(articlePage);
      now += 10000;
      history.pause(articlePage);
      const records = Object.values(history.read()[history.day(now)]);
      const entry = records.find(item => item.title === '计时测试');
      eq('阅读时长排除后台与闲置时间', entry.ms, 130000);
      eq('前后台切换不重复计算次数', entry.count, 1);
    } finally { history.pause(articlePage); Date.now = clock; }
    const oldFavorites = store.getFavorites();
    const tags = require(path.join(MINI,'utils/favorite-tags.js'));
    const oldMenu = wx.showActionSheet;
    try {
      store.saveFavorites([{url:'one',tags:['理论']},{url:'two'}]);
      wx.showActionSheet = opts => opts.success({tapIndex:0});
      tags.choose('two');
      eq('收藏复用已有标签', store.getFavorites()[1].tags[0], '理论');
      tags.choose('two');
      eq('再次选择移除标签', store.getFavorites()[1].tags.length, 0);
    } finally { wx.showActionSheet = oldMenu; store.saveFavorites(oldFavorites); }
    const excerpts = require(path.join(MINI, 'utils/excerpts.js'));
    ok('划线按所选颜色呈现', excerpts.underline('测试', [{start:0,text:'测试',color:'#6195c8'}]).includes('#6195c8'));
    eq('K1 首页列出三刊和学习时报', mags.map(m => m.key).join(','), 'qs,hqwg,djyj,studytimes');
    const metaOf = { qs: 'data/qs/meta.json', hqwg: 'data/hqwg/meta.json', djyj: 'data/meta.json' };
    for (const key of Object.keys(metaOf)) {
      const m = mags.filter((x) => x.key === key)[0];
      const meta = require(path.join(REPO, metaOf[key]));
      const years = new Set(meta.map((a) => a.y));
      const issueTotal = new Set(meta.map((a) => a.y + '-' + a.i)).size;
      // 期数必须是全部年份的期次总数，不能是年份数
      eq('K2 ' + key + ' 期数等于期次总数', m && m.issues, issueTotal);
      ok('K3 ' + key + ' 期数不是年份数', m && m.issues !== years.size, '期数 ' + (m && m.issues) + '，年份数 ' + years.size);
      eq('K4 ' + key + ' 篇数', m && m.articles, meta.length);
    }
  }

  // 验证从搜索、续读和目录三种入口打开同一文章的不同意图。
  {
    let route = '';
    wx.navigateTo = (opts) => { route = opts.url; };
    const sample = '调查研究\n\n第一段\n\n**调查**研究是基本功。';
    const hit = render.findPassage(sample, '调查研究', '调查研究');
    eq('L1 首个可见正文命中跳过重复标题', hit.id, 2);
    eq('L2 保留命中后文', hit.after, '是基本功。');
    eq('L3 Markdown 图片地址不能命中', render.findPassage('![图片](https://unused.test)', '', 'unused'), null);
    const searchPage = loadPage('pages/search/search.js');
    searchPage.onLoad({ mag: 'qs' });
    searchPage.passages.example = hit;
    searchPage.openArticle({ currentTarget: { dataset: { url: 'example' } } });
    ok('L4 搜索结果携带命中段落', route.endsWith('&paragraph=2'));
    const home = loadPage('pages/index/index.js');
    home.data.resume = { url: 'example', mag: 'qs' };
    home.openResume();
    ok('L5 首页续读传递专属入口', route.endsWith('&resume=1'));

    const reader = loadPage('pages/article/article.js');
    reader.loadArticle = () => {};
    const anchor = { id: 2, fraction: 0.25 };
    store.saveReadPosition('example', 0.4, 'qs', '测试', anchor);
    reader.onLoad({ url: 'example', resume: '1' });
    eq('L6 新阅读记录自动恢复段内位置', reader.entryPosition.anchor.id, 2);
    const jumps = [];
    wx.pageScrollTo = (opts) => jumps.push(opts.scrollTop);
    reader.contentHeight = 2667;
    reader.data.navTop = 24;
    reader.paragraphs = [{ id: 2, top: 1040, height: 400 }];
    reader.scrollToPosition(reader.entryPosition, 0);
    eq('L7 定位段内四分之一处', jumps.pop(), 1100);
    reader.paragraphs = [{ id: 2, top: 1340, height: 800 }];
    reader.scrollToPosition(reader.entryPosition, 0);
    eq('L8 图像撑高和字号变化后仍按段内位置定位', jumps.pop(), 1500);
    reader.scrollToPosition({ ratio: 0.4 }, 0);
    eq('L9 旧记录按比例恢复', jumps.pop(), 800);
    const normal = loadPage('pages/article/article.js');
    normal.loadArticle = () => {};
    normal.onLoad({ url: 'example' });
    ok('L10 从目录正常进入不自动跳转', !normal.entryPosition);
    normal.onLoad({ url: 'example', paragraph: '0' });
    eq('L11 正文搜索允许第一段为目标', normal.entryPosition.anchor.id, 0);
    const catalog = loadPage('pages/catalog/catalog.js');
    await catalog.loadCatalog('qs');
    const oldYear = catalog.data.years[1];
    catalog.toggleYear({ currentTarget: { dataset: { year: oldYear.year } } });
    catalog.toggleIssue({ currentTarget: { dataset: { year: oldYear.year, issue: oldYear.issues[0].issue } } });
    const tree = catalog.data.years;
    global.getCurrentPages = () => [{ route: 'pages/catalog/catalog', data: catalog.data }, normal];
    let back = 0;
    wx.navigateBack = () => back++;
    normal.goCatalog();
    catalog.onShow();
    eq('L12 从旧期原路返回', back, 1);
    ok('L13 返回保留旧年和旧期的展开状态', tree === catalog.data.years && tree[1].open && tree[1].issues[0].open);
    catalog.setData({'years[0].open':false,'years[0].issues[0].open':false,'years[0].issues[0].sections':[]});
    catalog.jumpLatest();
    ok('点击宽屏封面展开最新期并填充文章',tree[0].open && tree[0].issues[0].open && tree[0].issues[0].sections.length);
    catalog.onResize({size:{windowWidth:767}});
    eq('窄屏目录隐藏封面',catalog.data.wide,false);
    catalog.onResize({size:{windowWidth:1024}});
    eq('宽屏目录显示封面',catalog.data.wide,true);
    const scroll=wx.pageScrollTo;
    const set=catalog.setData;
    let destination;
    try {
      wx.pageScrollTo=options=>{destination=options.selector;};
      catalog.setData=(patch,callback)=>{set(patch);if(callback)callback();};
      catalog.edition=202501;
      catalog.displayCatalog([{y:2026,i:1,t:'最新',h:true},{y:2025,i:1,t:'上一年',h:true}],false);
      eq('延后打开通知定位指定期次',destination,'#edition-2025-1');
      ok('目标期文章可见',catalog.data.years[1].open && catalog.data.years[1].issues[0].sections.length>0);
    } finally { wx.pageScrollTo=scroll;catalog.setData=set; }
    catalog.onUnload();
    global.getCurrentPages = () => [];

    const fav = loadPage('pages/favorites/favorites.js');
    store.saveFavorites([null, {}, { url: 'one', t: '第一篇', mag: 'qs', y: 2026, i: 1 }, { url: 'two', t: '第二篇', mag: 'hqwg', y: 2025, i: 2 }]);
    fav.onShow();
    eq('收藏页跳过缺失地址的缓存项', fav.data.favorites.length, 2);
    fav.toggleManage();
    const write = wx.setStorageSync;
    wx.setStorageSync = () => { throw new Error('存储已满'); };
    fav.removeFavorite({ currentTarget: { dataset: { url: 'one' } } });
    eq('保存失败保留收藏列表', fav.data.favorites.length, 2);
    eq('收藏写入失败不会返回成功', store.toggleFavorite({ url: 'three' }), null);
    wx.setStorageSync = write;

    const brokenLink = loadPage('pages/article/article.js');
    brokenLink.onLoad({ mag: 'qs', url: '%ZZ' });
    eq('异常分享链接进入错误页', brokenLink.data.invalidLink, true);
    fav.removeFavorite({ currentTarget: { dataset: { url: 'one' } } });
    eq('L14 管理模式只移除指定文章', store.getFavorites().map((item) => item.url).join(','), 'two');
    let exported = '';
    wx.setClipboardData = (opts) => { exported = opts.data; };
    fav.exportFavorites();
    ok('L15 导出含篇名刊名期次原地址', ['第二篇', '红旗文稿', '2025年第2期', 'two'].every((v) => exported.includes(v)));
    fav.removeFavorite({ currentTarget: { dataset: { url: 'two' } } });
    ok('L16 最后一条移除后返回空状态', !fav.data.managing && !fav.data.favorites.length);
  }

  {
    const theme = require(path.join(MINI, 'utils/theme.js'));
    const page = loadPage('pages/article/article.js');
    const apply = (preference, system) => {
      store.saveReadingSettings({ theme: preference, paper: 'warm' });
      theme.syncSystem(system);
      page.applySettings();
      return page.data.themeClass;
    };
    eq('M1 自动外观读取系统夜间', apply('auto', 'dark'), 'theme-dark');
    ok('M2 夜间正文使用浅色文字', page.data.bodyStyle.includes('#c6c2ba'));
    eq('M3 自动外观恢复日间', apply('auto', 'light'), '');
    ok('M4 日间恢复原纸张', page.data.rootStyle.includes('#f3ecd7'));
    eq('M5 手动日间优先', apply('light', 'dark'), '');
    eq('M6 手动夜间优先', apply('dark', 'light'), 'theme-dark');
  }

  {
    const page = loadPage('pages/search/search.js');
    page.onLoad({ mag: 'qs' });
    page.setData({ query: '中国' });
    const net = require(path.join(MINI, 'utils/net.js'));
    const original = net.getJSON;
    let release;
    try {
      net.getJSON = (url) => new Promise((resolve) => {
        const finish = () => resolve({ data: require(path.join(REPO, url)) });
        if (url.includes('/qs/')) release = finish;
        else finish();
      });
      const slow = page.doSearch();
      page.setData({ scope: 'hqwg' });
      await page.doSearch();
      release();
      await slow;
      page.nextPage();
      ok('慢响应不会覆盖当前刊目录', page.metaMag.includes('/hqwg/') && page.data.results.every(r => r.mag === 'hqwg'));
      page.setData({ scope: 'djyj' });
      net.getJSON = async () => { throw new Error('断网'); };
      await page.doSearch();
      ok('断网进入可重试状态', page.data.searchError);
    } finally { net.getJSON = original; }
    const short = loadPage('pages/article/article.js');
    short.contentHeight = 300;
    short.readableHeight = 600;
    short.updateProgress(0);
    eq('一屏短文进度', short.data.progress, 100);
    short.pendingImages = new Set(['图']);
    short.updateProgress(0);
    ok('图片未完成布局时不提前读完', short.data.progress < 100);
    const photo = '![](https://www.qstheory.cn/photo.jpg)\n\n';
    const caption = render.renderBody(photo + '图为会议现场。 新华社记者 王某/摄\n\n第一段正文。');
    ok('图片说明单独排版，普通段落沿用正文', caption.blocks[0].image && caption.blocks[1].html.includes('.85em') && !caption.blocks[2].html.includes('.85em'));
  }

  {
    let articles = 0;
    let pictures = 0;
    const problems = [];
    for (const dir of ['data/qs', 'data/hqwg', 'data']) {
      const shards = new Map();
      for (const article of require(path.join(REPO, dir, 'meta.json'))) {
        if (!article.h) continue;
        const issue = article.y + '-' + article.i;
        if (!shards.has(issue)) shards.set(issue, require(path.join(REPO, dir, 'issues', issue + '.json')));
        const body = shards.get(issue)[article.u];
        const out = render.renderBody(body, { title: article.t, author: article.a });
        const expected = Array.from(body.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g), m =>
          m[1].replace(/^http:\/\/(www\.)?qstheory\.cn\//i, 'https://$1qstheory.cn/'));
        const actual = out.blocks.filter(b => b.image).map(b => b.image);
        if (JSON.stringify(expected) !== JSON.stringify(actual) ||
            /!\[[^\]]*\]\(|\*\*[^\n]{1,60}\*\*|https?:\/\/[^\s<>]+\.(?:jpe?g|png|webp|gif)\b/i.test(out.plain)) problems.push(article.t);
        pictures += actual.length;
        articles++;
      }
    }
    ok('三刊全文的图片顺序、地址与可见标记检查', !problems.length, articles + ' 篇，' + pictures + ' 张图；' + problems.slice(0, 5).join('、'));
    const src = 'https://www.qstheory.cn/example.jpg';
    const image = '<div style="text-align:center">**![](' + src + ')**</div>';
    const reader = loadPage('pages/article/article.js');
    reader.renderBody(image, { t: '统计图表', y: 2025, i: 1 });
    ok('纯图表不计网址字数或阅读时间', reader.data.words === 0 && reader.data.metaText.endsWith('图表') && !reader.data.metaText.includes('分钟'));
    const e = { currentTarget: { dataset: { id: 0, src } } };
    reader.imageFailed(e);
    ok('失败时在原段落提供重试', reader.data.failedImages.p0);
    reader.retryImage(e);
    ok('重试时重新挂载原图', !reader.data.failedImages.p0 && reader.pendingImages.has(src));
    reader.imageSettled(e);
    reader.onUnload();
    const caption = render.renderBody(image + '\n\n图为现场。');
    eq('图注文字单独计数并留在图后', caption.words, 5);
    ok('图注保留原段落编号和小字号', caption.blocks[1].id === 1 && caption.blocks[1].html.includes('.85em'));
  }

  {
    const issues = require(path.join(MINI, 'utils/issue-state.js'));
    wx.removeStorageSync('reader_issue_state');
    const manifest = (issue, version) => ({ qs: { latest: [2026, issue], version } });
    eq('首次进入建立新刊基线', issues.update(manifest(1, 'a')).qs, false);
    eq('旧文订正不会误报新刊', issues.update(manifest(1, 'b')).qs, false);
    eq('新一期显示提示', issues.update(manifest(2, 'c')).qs, true);
    const reminders=require(path.join(MINI,'utils/reminders.js'));
    reminders.set('qs',false);
    eq('本机关闭指定刊物的新刊标记',reminders.badges(issues.state()).qs,false);
    reminders.set('qs',true);
    eq('打开标记不丢失新刊状态',reminders.badges(issues.state()).qs,true);
    const preferences=loadPage('pages/settings/detail.js');
    preferences.onLoad({mode:'reminders'});
    const original={available:reminders.available,request:reminders.request};
    const actions=[];
    try {
      reminders.available=true;
      reminders.request=async (action,mag)=>{
        actions.push(action);
        return {pending:action==='subscribe'?[mag]:[],processing:[]};
      };
      preferences.onShow();
      eq('进入提醒设置不自动发起首次微信登录',actions.length,0);
      await preferences.changeSubscription();
      const tap={currentTarget:{dataset:{mag:'qs'}}};
      await preferences.changeSubscription(tap);
      ok('微信提醒单刊订阅成功后显示取消入口',preferences.data.subscribed.qs && !preferences.data.subscribed.hqwg);
      await preferences.changeSubscription(tap);
      eq('一次性提醒查询订阅取消顺序正确',actions.join(','),'status,subscribe,cancel');
      preferences.setData({processing:{qs:true}});
      await preferences.changeSubscription(tap);
      eq('发送未确认时不重复申请',actions.length,3);
    } finally { Object.assign(reminders,original); }
    issues.visit('qs', 2026, 1);
    eq('浏览旧期保留提示', issues.state().qs.seen, 202601);
    issues.visit('qs', 2026, '2');
    eq('浏览最新期清除提示', issues.state().qs.seen, 202602);

    const clips = require(path.join(MINI, 'utils/excerpts.js'));
    const reader = loadPage('pages/article/article.js');
    const article = { t: '测试', u: 'https://example.org/test', y: 2026, i: 2 };
    reader.setData({ article, url: article.u, mag: 'qs', magName: '求是', marking: true });
    reader.renderBody('第一段。\n\n重复内容。\n\n最后一段。', article);
    reader.saveSelection({index:1, chars:Array.from('重复内容。'), start:1, end:2}, '标注', '笔记');
    const clip = clips.all()[0];
    eq('保存选中的字和标注', clip.text + clip.note, '复内笔记');
    const shifted = [{html: clip.paragraphText}].concat(reader.cleanBlocks);
    eq('重复段落依照前后文定位', clips.locate(clip, shifted), 2);
    eq('原句改写不跳到错误位置', clips.locate(clip, []), -1);
    const fav = loadPage('pages/favorites/favorites.js');
    fav.onShow();
    const created = new Date(2026, 10, 3, 12).getTime();
    clips.write([{...clip,noteAt:created},{...clip,id:'line',note:''},{...clip,id:'blank',note:'  '}]);
    fav.refreshList();
    eq('笔记包含想法和两条纯划线',fav.data.noteCount,3);
    eq('每条想法独立展示创建日期',fav.data.noteFeed.find(c => c.id === clip.id).dateLabel,'2026年11月3日');
    eq('空白想法按纯划线展示',fav.data.noteFeed.filter(c => !c.note).length,2);
    clips.write([{...clip,noteAt:created}]);
    fav.searchNotes({detail:{value:'搜索不到的内容'}});
    eq('搜索无结果时清空想法列表', fav.data.noteFeed.length, 0);
    fav.searchNotes({detail:{value:''}});
    fav.setData({editor:{id:clip.id}});
    fav.submitThought({detail:{value:'复习时再读'}});
    eq('编辑想法保留创建日期',fav.data.noteFeed[0].dateLabel,'2026年11月3日');
    eq('编辑想法后可按新内容找回原摘录', clips.all()[0].note, '复习时再读');
    fav.removeClip({currentTarget: {dataset: {id: clip.id}}});

    eq('取消后清除摘录', clips.all().length, 0);
    fav.restore();
    eq('撤销恢复原摘录', clips.all()[0].id, clip.id);
    fav.onUnload();
    reader.onUnload();
  }

  {
    const net = require(path.join(MINI, 'utils/net.js'));
    const issues = require(path.join(MINI, 'utils/issue-state.js'));
    const pack = await packs.load('qs');
    const newer = Object.assign({}, pack.meta[0], {y:2099, i:1, t:'新版目录', u:'https://example.org/new'});
    issues.update({qs:{latest:[2099,1],version:'new'}});
    net.writeCache(net.cacheKey('data/qs/meta.json'), JSON.stringify([newer].concat(pack.meta)));
    const online = net.getJSON;
    net.getJSON = async () => { throw new Error('offline'); };
    try {
      const page = loadPage('pages/catalog/catalog.js');
      const ready = page.loadCatalog('qs');
      eq('离线首屏优先显示已同步的新期', page.data.years[0].year, 2099);
      await ready;
      eq('版本查询失败仍保留完整新目录', page.data.totalArticles, pack.meta.length + 1);
    } finally { net.getJSON = online; }
  }

  {
    const net = require(path.join(MINI,'utils/net.js'));
    const pathName = 'data/reader/versions.json';
    net.clearCache();
    const count = requestLog.length;
    await Promise.all([net.getJSON(pathName), net.getJSON(pathName)]);
    eq('并发版本检查共用一次请求', requestLog.length - count, 1);
    const original = net.record(pathName);
    net.writeCache(net.cacheKey(pathName), JSON.stringify(Object.assign({}, original, {checkedAt:1})));
    await net.getJSON(pathName);
    ok('304 校验时间已持久保存', net.record(pathName).checkedAt > 1);
    const request = wxMock.request;
    try {
      wxMock.request = opts => opts.success({statusCode:200, data:'{"fresh":true}', header:{ETag:'new'}});
      failRename = true;
      await net.getJSON(pathName);
      eq('替换失败保留原版本标签', net.record(pathName).etag, original.etag);
      ok('替换失败保留原数据', !net.record(pathName).data.fresh);
    } finally { failRename = false; wxMock.request = request; }

    const historical = require(path.join(MINI,'data/mini_index.js')).rows.find(row => row[0] === 'qs' && row[1] === 2020);
    const [source, year, issue, , articleUrl] = historical;
    let shardRequests = 0;
    try {
      wxMock.request = opts => {
        shardRequests++;
        opts.success({statusCode:200, header:{ETag:'issue'}, data:JSON.stringify({[articleUrl]:'整期正文'})});
      };
      await Promise.all([net.loadIssue(source, year, issue, true), search.loadIssueShard(source, year, issue)]);
      eq('预读与搜索合并整期请求', shardRequests, 1);
      appInstance.globalData.online = false;
      eq('缓存分片离线可搜', (await search.loadIssueShard(source, year, issue))[articleUrl], '整期正文');
      eq('没有单篇缓存时从整期打开文章', (await net.readArticle(source, articleUrl)).data.body, '整期正文');
      eq('再次搜索和打开正文均未下载', shardRequests, 1);
      appInstance.globalData.online = true;
      net.writeCache('data_reader_qs_12435678.json','{}');
      quotaFailure = true;
      await net.loadIssue(source, 2098, 1, true);
      eq('预读空间不足保留原缓存', net.readCache('data_reader_qs_12435678.json'), '{}');
      await net.loadIssue(source, 2098, 2, true);
      eq('空间不足暂停后续预读', shardRequests, 2);
    } finally { appInstance.globalData.online = true; wxMock.request = request; }

    const mag = 'qs', url = 'https://example.org/offline-article';
    const id = require(path.join(MINI,'utils/article-id.js')).articleId(url);
    const file = 'data/reader/qs/' + id + '.json';
    const data = {article:{u:url},body:'已保存的文字'};
    net.writeCache(net.cacheKey(file), JSON.stringify({cacheFormat:1, data, checkedAt:1, etag:'old'}));
    appInstance.globalData.online = false;
    const requests = requestLog.length;
    try {
      eq('过期文章断网立即可读', (await net.readArticle(mag,url)).data.body, data.body);
      eq('已知离线不会发正文请求', requestLog.length, requests);
    } finally { appInstance.globalData.online = true; }
    let finish;
    try {
      wxMock.request = opts => {finish = () => opts.success({statusCode:200, header:{ETag:'revised'},data:JSON.stringify({article:data.article,body:'修订文字'})});};
      const opened = await net.readArticle(mag,url);
      eq('弱网校验期间先显示旧正文', opened.data.body, data.body);
      finish();
      await new Promise(resolve => setImmediate(resolve));
      eq('后台修订供下次打开', (await net.readArticle(mag,url)).data.body, '修订文字');
      eq('后台修订不替换当前阅读内容', opened.data.body, data.body);
    } finally { wxMock.request = request; }
  }

  {
    const net = require(path.join(MINI,'utils/net.js'));
    net.clearCache();
    net.writeCache('data_reader_qs_12345678.json','{}');
    net.writeCache('data_qs_meta.json','[]');
    quotaFailure = true;
    ok('空间不足时清理旧正文后重试成功', net.writeCache('data_reader_qs_23456789.json','{}'));
    eq('空间回收只淘汰正文副本', net.readCache('data_reader_qs_12345678.json'), null);
    eq('回收后保留完整目录', net.readCache('data_qs_meta.json'), '[]');
    const reader = loadPage('pages/article/article.js');
    reader.retryOnReconnect = true;
    reader.data.loading = false;
    let retries = 0;
    reader.loadArticle = () => retries++;
    const stack = global.getCurrentPages;
    try {
      global.getCurrentPages = () => [reader,{}];
      reader.onNetworkChange(true);
      eq('后台阅读页不重试', retries, 0);
      global.getCurrentPages = () => [reader];
      reader.onNetworkChange(true);
      reader.onNetworkChange(true);
      eq('网络恢复时仅当前失败阅读页重试一次', retries, 1);
    } finally { global.getCurrentPages = stack; }
  }

  {
    const reader = loadPage('pages/article/article.js');
    reader.setData({navTop:32});
    const placement = reader.menuPlacement(2,44,68);
    ok('选区靠近左上角时气泡下移并保留边距', placement.menuBelow && placement.menuLeft === 8 && placement.menuTop > 68);
    const normal = reader.menuPlacement(180,230,256);
    ok('正文中部选词菜单紧贴选区上方', !normal.menuBelow && normal.menuWidth === 232 && normal.menuTop < 230);
  }
  for (const name of ['index', 'about', 'article']) {
    const page = loadPage('pages/'+name+'/'+name+'.js');
    page.setData({resume:{title:'私人记录'},url:'',article:{}});
    const card = page.onShareAppMessage({from:'menu'});
    eq(name+' 菜单分享进入首页',card.path,'/pages/index/index');
    ok(name+' 使用固定配图且不传个人信息',card.title==='读报刊，查往期，记想法' && card.imageUrl==='/assets/share/home.jpg' &&
      fs.existsSync(path.join(MINI,card.imageUrl)) && !JSON.stringify(card).includes('私人记录'));
  }
  for (const mag of ['qs', 'hqwg', 'djyj']) {
    const catalog = loadPage('pages/catalog/catalog.js');
    catalog.setData({mag});
    const card = catalog.onShareAppMessage({from:'menu'});
    eq(mag+' 菜单转发直达对应目录',card.path,'/pages/catalog/catalog?mag='+mag);
    eq(mag+' 目录分享保留书法图',card.imageUrl,'/assets/share/'+mag+'.jpg');
    const reader = loadPage('pages/article/article.js');
    const article = require(path.join(MINI, 'packs', mag, 'snapshot.js')).meta[0];
    reader.setData({mag, article, url:article.u});
    const timeline = reader.onShareTimeline();
    eq(mag + ' 朋友圈显示文章标题', timeline.title, article.t);
    eq(mag + ' 朋友圈参数指向原文', timeline.query, 'mag=' + mag + '&url=' + encodeURIComponent(article.u));
    eq(mag + ' 朋友圈配图使用刊名书法图', timeline.imageUrl, '/assets/share/' + mag + '.jpg');
    const share = reader.onShareAppMessage();
    eq(mag + ' 正文分享只显示文章标题', share.title, article.t);
    reader.setData({article:{t:article.t}});
    eq(mag + ' 缺期次时仅分享篇名', reader.onShareAppMessage().title, article.t);
    ok(mag + ' 分享卡片使用随包书法图', share.imageUrl === '/assets/share/' + mag + '.jpg' && fs.existsSync(path.join(MINI, share.imageUrl)));
    eq(mag + ' 分享直达原文', share.path, '/pages/article/article?mag=' + mag + '&url=' + encodeURIComponent(article.u));
  }

  {
    const reader = loadPage('pages/article/article.js');
    const config = JSON.parse(fs.readFileSync(path.join(MINI,'app.json'),'utf8'));
    ok('允许平板旋转、电脑窗口缩放和手机横屏',config.resizable && config.window.pageOrientation === 'auto');
    const metrics = require(path.join(MINI,'utils/nav.js')).metrics;
    const getWindow = wx.getWindowInfo, getMenu = wx.getMenuButtonBoundingClientRect;
    try {
      wx.getWindowInfo = () => ({windowWidth:1280,statusBarHeight:0});
      wx.getMenuButtonBoundingClientRect = () => null;
      eq('桌面窗口状态栏高度可以为零',metrics().headingTop,0);
      wx.getMenuButtonBoundingClientRect = () => ({left:1170,top:16,bottom:48});
      eq('宽屏操作区避开微信胶囊',metrics().headingRight,118);
    } finally { wx.getWindowInfo=getWindow; wx.getMenuButtonBoundingClientRect=getMenu; }
    reader.setData({selection:{start:0,end:1}, navTop:24});
    reader.selectionRects = [{left:10,right:25,top:120,bottom:140},{left:25,right:40,top:120,bottom:140},{left:10,right:25,top:155,bottom:175}];
    reader.selectionAnchor=0; reader.selectionOrigin=1;
    reader.selectionTouchMove({touches:[{clientX:22,clientY:151}]});
    eq('跨行拖到行间也能扩选', reader.data.selection.end, 2);
    reader.extendToPoint({clientX:350,clientY:160});
    eq('短行尾部空白仍命中当前行',reader.data.selection.end,2);
    const originalSet = reader.setData;
    let writes = 0;
    reader.setData = patch => { writes++; originalSet(patch); };
    reader.selectionWindowHeight = 667;
    reader.handleStart({currentTarget:{dataset:{edge:'end'}},touches:[{identifier:7,clientX:25,clientY:190}]});
    writes = 0;
    for(let i=0;i<50;i++) reader.selectionTouchMove({touches:[{identifier:7,clientX:26,clientY:190}]});
    await new Promise(resolve => setTimeout(resolve,25));
    eq('同一字符连续移动无需刷新视图',writes,0);
    reader.selectionTouchMove({touches:[{identifier:7,clientX:40,clientY:155}]});
    reader.finishDrag({type:'touchend',changedTouches:[{identifier:7,clientX:40,clientY:155}]});
    eq('帧间松手保留最后一个触点',reader.data.selection.end,1);
    ok('松手停止定时任务',!reader.dragTimer && !reader.edgeTimer && !reader.data.dragging);
    reader.contentHeight = 1500;
    reader.onPageScroll({scrollTop:32});
    eq('滚动不改动全篇字符坐标',reader.selectionRects[0].top,120);
    eq('滚动后手柄位置跟随选区',reader.data.handles[0].y,88);
    clearTimeout(reader.positionTimer);
    reader.handleStart({currentTarget:{dataset:{edge:'start'}},touches:[{identifier:5,clientX:10,clientY:73}]});
    reader.selectionTouchMove({touches:[{identifier:3,clientX:10,clientY:300}]});
    ok('第二根手指不能抢走正在拖动的手柄',!reader.dragPoint);
    reader.finishDrag({type:'touchend',changedTouches:[{identifier:5,clientX:10,clientY:108}]});
    ok('滚动后反向拖动可跨越固定端',reader.data.selection.start===1 && reader.data.selection.end===2);
    reader.paragraphs = [{id:9,top:52,height:80}];
    reader.rememberLayoutAnchor();
    eq('旋转前记录段落内位置',reader.entryPosition.anchor.fraction,0.25);
    reader.onReaderTouch();
    const query = wx.createSelectorQuery;
    try {
      reader.selectionModel = {chars:['甲','乙','丙']};
      wx.createSelectorQuery = () => ({
        in(){return this;},selectAll(){return this;},boundingClientRect(){return this;},
        selectViewport(){return this;},scrollOffset(){return this;},
        exec(cb){ cb([[0,1,2].map(i=>({left:20*i,right:20*i+20,top:220,bottom:240})),{scrollTop:32}]); }
      });
      reader.measureSelection();
      ok('重排后保留选中文字并刷新手柄',reader.data.selection.start===1 && reader.data.selection.end===2 &&
        reader.data.handles[0].x===20 && reader.data.handles[1].y===240);
    } finally { wx.createSelectorQuery = query; }
    reader.setData = originalSet;
    const note={id:'test-saved',text:'引文',note:'想法'};
    reader.notesByParagraph={0:[note]};
    reader.setData({selection:null});
    reader.viewMarks({currentTarget:{dataset:{index:0}}});
    eq('点已划线段落可查看想法', reader.data.viewedNotes[0].note, '想法');
    const fav=loadPage('pages/favorites/favorites.js');
    const navigate=wx.navigateTo;
    let route='';
    try {
      wx.navigateTo=opts => {route=opts.url;};
      fav.openArticle({currentTarget:{dataset:{mag:'hqwg',url:'https://example.org/a'}}});
      ok('收藏文章与笔记标题可直达对应刊物正文',route.endsWith('mag=hqwg&url=https%3A%2F%2Fexample.org%2Fa'));
      fav.setData({excerpts:[{...note,mag:'hqwg',url:'https://example.org/a'}]});
      fav.openClip({currentTarget:{dataset:{id:note.id}}});
      ok('想法预览可定位到原文摘录',route.includes('excerpt=test-saved'));
    } finally {wx.navigateTo=navigate;}
  }

  {
    const reader=loadPage('pages/article/article.js');
    reader.cleanBlocks=[{id:0,html:'<p style="margin:0 0 .67em;text-align:justify;text-indent:2em;"><strong>开头</strong>后续文字。</p>'}];
    reader.beginSelection({currentTarget:{dataset:{index:0}},touches:[]});
    ok('进入选区沿用原段落缩进和段距',reader.data.selection.style.includes('text-indent:2em') && reader.data.selection.style.includes('margin:0 0 .67em'));
    ok('选区保留局部粗体',reader.data.selection.glyphs[0].style.includes('bold') && !reader.data.selection.glyphs[2].style.includes('bold'));
    reader.cleanBlocks=[{id:0,html:'<p style="margin:0 0 .9em;">未设置缩进。</p>'}];
    reader.beginSelection({currentTarget:{dataset:{index:0}},touches:[]});
    ok('原文无缩进时选区也无缩进',!reader.data.selection.style.includes('text-indent'));
  }

  {
    const clips=require(path.join(MINI,'utils/excerpts.js'));
    const previous=clips.all();
    const reader=loadPage('pages/article/article.js');
    reader.cleanBlocks=[
      {id:10,html:'<p style="text-indent:2em;margin:0 0 .67em;">甲乙丙丁</p>'},
      {id:11,html:'<p style="text-indent:2em;">戊<strong>己庚</strong>辛</p>'},
      {id:12,html:'<p style="text-indent:0;">壬癸😀。</p>'}
    ];
    reader.setData({url:'multi-paragraph',mag:'qs',magName:'求是',article:{u:'multi-paragraph',t:'跨段文章',y:2026,i:1}});
    reader.beginSelection({currentTarget:{dataset:{index:1}},touches:[]});
    eq('长按第二段以全篇字符位置启动',reader.data.selection.start,4);
    ok('选区位置索引保留在逻辑层',!reader.data.selection.positions && !reader.data.selection.chars);
    reader.setData({'selection.start':2,'selection.end':10});
    reader.saveSelection(reader.data.selection,'标注','跨段想法');
    const clip=clips.all().find(c=>c.url==='multi-paragraph');
    eq('跨三段只保存一条摘录且保留换段',clip.text,'丙丁\n\n戊己庚辛\n\n壬癸😀');
    eq('每个段落单独记录范围',JSON.stringify(clip.segments.map(s=>[s.paragraph,s.start,s.text])),JSON.stringify([[10,2,'丙丁'],[11,0,'戊己庚辛'],[12,0,'壬癸😀']]));
    ok('三段均显示同一条划线',Object.values(reader.data.interactive).every(p=>p.runs.some(r=>r.ids.includes(clip.id))) && Object.keys(reader.data.interactive).length===3);
    reader.viewMarks({currentTarget:{dataset:{index:2,ids:[clip.id]}}});
    eq('点末段划线可查看完整跨段想法',reader.data.viewedNotes[0].note,'跨段想法');
    eq('从收藏返回跨段摘录起始段',clips.locate(clip,reader.cleanBlocks),0);
    reader.setData({editor:{id:clip.id}});
    reader.submitThought({detail:{value:'修改后的跨段想法'}});
    eq('跨段想法编辑后保持完整选区',clips.all().find(c=>c.id===clip.id).segments.length,3);
    clips.write(previous);
    reader.refreshMarks();
    eq('删除跨段摘录移除全部段落划线',Object.keys(reader.data.interactive).length,0);
  }

  {
    const previousComponent=global.Component, previousModal=wx.showModal;
    let definition, event='', modal;
    try {
      global.Component=value=>{definition=value;};
      require(path.join(MINI,'components/note-editor/index.js'));
      const editor={data:{...definition.data},properties:{initial:''},setData(values){Object.assign(this.data,values);},triggerEvent(name){event=name;},...definition.methods};
      wx.showModal=options=>{modal=options;};
      editor.input({detail:{value:'   '}});
      eq('想法仅含空格时不可保存',editor.data.canSave,false);
      editor.input({detail:{value:'未保存的想法'}});
      editor.cancel();
      ok('关闭已修改想法先确认且不丢失草稿',!!modal && !event && editor.data.draft==='未保存的想法');
      modal.success({confirm:false});
      eq('继续编辑保留面板',event,'');
      modal.success({confirm:true});
      eq('确认放弃后才关闭面板',event,'cancel');
    } finally {global.Component=previousComponent;wx.showModal=previousModal;}
  }

  {
    const clips=require(path.join(MINI,'utils/excerpts.js'));
    const heading={id:1,html:'<p class="md-heading" style="font-size:1em;color:#8b0000;text-align:center;font-weight:700;">正文一级标题</p>'};
    eq('正文标题允许划线',clips.visible(heading),'正文一级标题');
    const model=clips.selectionBlocks([heading]);
    ok('标题选区保留居中、红色与粗体',model.paragraphs.p1.style.includes('text-align:center') && model.paragraphs.p1.style.includes('#8b0000') && model.paragraphs.p1.style.includes('700'));
    const reader=loadPage('pages/article/article.js');
    const first={id:'a',text:'第一条',start:0}, second={id:'b',text:'第二条',start:0};
    reader.notesByParagraph={0:[first],1:[first],2:[second]};
    reader.viewMarks({currentTarget:{dataset:{index:2,ids:['b']}}});
    ok('点击正文划线打开同一个目录面板的笔记标签',reader.data.showToc && reader.data.panelTab==='notes');
    eq('点击后段笔记定位对应条目',reader.data.noteTarget,'note-entry-1');
    eq('当前划线按笔记 ID 高亮',reader.data.activeNoteId,'b');
    reader.editMark({currentTarget:{dataset:{id:'a'}}});
    reader.closeEditor();
    eq('编辑其他想法后定位跟随该条',reader.data.noteTarget,'note-entry-0');
    eq('点击后段笔记展示本篇全部且跨段不重复',JSON.stringify(reader.data.viewedNotes.map(c=>c.id)),JSON.stringify(['a','b']));
    reader.closeSheets();
    reader.toggleToc();
    eq('从底栏重开默认回到本期目录',reader.data.panelTab,'issue');
    eq('本篇笔记数量跨段去重',reader.data.viewedNotes.length,2);
    reader.switchPanelTab({currentTarget:{dataset:{tab:'notes'}}});
    eq('从目录手动切换本篇笔记',reader.data.panelTab,'notes');
    reader.cleanBlocks=[{id:3},{id:8},{id:11}];
    const originalScroll=wx.pageScrollTo, originalSet=reader.setData;
    let selector;
    try {
      wx.pageScrollTo = options=>{selector=options.selector;};
      reader.setData=function(patch,done){originalSet.call(this,patch);if(done)done();};
      reader.jumpToNote({currentTarget:{dataset:{id:'b'}}});
      eq('点摘录关闭面板并返回对应原文段落',selector,'#para-11');
      eq('摘录跳转后恢复阅读',reader.data.showToc,false);
    } finally {clearTimeout(reader.flashTimer);wx.pageScrollTo=originalScroll;reader.setData=originalSet;}
  }

  {
    const reader = loadPage('pages/article/article.js');
    const original = wx.loadFontFace;
    const requests = [];
    wx.loadFontFace = config => requests.push(config);
    try {
      await reader.requestFont('default',true);
      eq('默认字体无需网络',requests.length,0);
      const failed = reader.requestFont('serif',true);
      requests.shift().fail(new Error('offline'));
      await failed;
      eq('加载失败保留当前字体',reader.data.fontFace,'default');
      const first = reader.requestFont('serif',true);
      const second = reader.requestFont('kai',true);
      requests[1].success();
      await second;
      requests[0].success();
      await first;
      eq('晚到的宋体请求不会覆盖文楷',store.getReadingSettings().fontFace,'kai');
      reader.setData({selection:{start:0,end:2}});
      await reader.requestFont('serif',true);
      eq('划线时暂不重排',reader.data.fontFace,'kai');
      reader.endSelection();
      eq('结束划线应用字体',reader.data.fontFace,'serif');
      eq('同一会话已加载字体不重复请求',requests.length,2);
      await reader.requestFont('default',true);
      eq('恢复默认字体清除覆盖样式',reader.data.fontStyle,'');
    } finally { wx.loadFontFace=original; }
  }

  {
    const shell = loadPage('pages/index/index.js');
    const original = wx.switchTab;
    let navigations = 0;
    wx.switchTab = () => navigations++;
    try {
      shell.openMagazine({currentTarget:{dataset:{mag:'qs'}}});
      shell.selectMain(2);
      shell.selectMain(1);
      shell.selectMain(0);
      shell.openMagazine({currentTarget:{dataset:{mag:'hqwg'}}});
      eq('书架目录设置收藏往返共用页面',navigations,0);
      eq('切换刊物后目录与分享指向当前刊',shell.onShareAppMessage().path,'/pages/catalog/catalog?mag=hqwg');
    } finally { wx.switchTab=original; }
  }

  {
    const routing = require(path.join(MINI, 'utils/tabbar.js'));
    const original = wx.switchTab;
    const ready = [];
    const switches = [];
    const shell = {prepareMain(index, done) { ready.push({index, done}); }};
    try {
      wx.switchTab = options => switches.push(options);
      routing.mountMain(shell);
      routing.openMain(0);
      routing.openMain(2);
      ready[0].done();
      eq('切换前等待目标首帧并丢弃过期点击', switches.length, 0);
      ready[1].done();
      eq('只有最新标签触发主页面跳转', switches.length, 1);
      eq('跳转设置时保留目标标签', routing.requestedMain(), 2);
      routing.unmountMain(shell);
      routing.openMain(0);
      eq('首次进入时保留书架目标', routing.requestedMain(), 0);
      switches[1].fail();
      eq('跳转失败清除待处理目标', routing.requestedMain(), null);
    } finally {
      routing.unmountMain(shell);
      routing.finishMain();
      wx.switchTab = original;
    }
  }

  {
    const reader = loadPage('pages/article/article.js');
    const original = wx.createSelectorQuery;
    const rows = [{top:30,height:48},{top:78,height:96},{top:174,height:56}];
    const issueArticles = rows.map((_,i)=>({url:'article-'+i}));
    try {
      wx.createSelectorQuery = () => ({
        in(){return this;}, select(){return this;}, selectAll(){return this;},
        boundingClientRect(){return this;}, exec(done){done([{height:180},rows]);}
      });
      rows.forEach((row,i)=>{
        reader.setData({showToc:true,issueArticles,url:issueArticles[i].url});
        reader.centerIssue();
        eq('目录首中尾滚动贴边或居中 '+i,reader.data.issueTop,[0,6,20][i]);
        eq('目录首尾没有占位空白 '+i,reader.data.issueListHeight,200);
      });
    } finally { wx.createSelectorQuery=original; }
  }

  {
    const theme = require(path.join(MINI,'utils/theme.js'));
    const previous = store.getReadingSettings();
    const reader = loadPage('pages/article/article.js');
    const pages = ['index','catalog','favorites','search','about'].map(name=>loadPage('pages/'+name+'/'+name+'.js'));
    pages[0].loadCovers = pages[0].refreshIssues = pages[0].loadResume = () => {};
    const oldBg = wx.setBackgroundColor, oldBar = wx.setNavigationBarColor;
    const register = global.App, getPages = global.getCurrentPages, originalGetApp = global.getApp;
    let bg, front;
    wx.setBackgroundColor = options => {bg=options.backgroundColor;};
    wx.setNavigationBarColor = options => {front=options.frontColor;};
    const net = require(path.join(MINI,'utils/net.js')), getJSON=net.getJSON;
    net.getJSON = async () => { throw new Error('offline'); };
    try {
      let app;
      global.App = config => { app=config; };
      require(path.join(MINI,'app.js'));
      global.getApp = () => app;
      global.getCurrentPages = () => [reader];
      for (const p of pages) p.getTabBar = () => ({setData:patch=>{p.tabDark=patch.dark;}});
      for (const [pref,system,dark] of [['dark','light',true],['light','dark',false],['auto','dark',true],['auto','light',false]]) {
        theme.syncSystem(system);
        reader.setTheme({currentTarget:{dataset:{v:pref}}});
        for (const p of pages) await p.onShow();
        ok('缓存页面重显同步外观 '+pref+'/'+system,pages.every(p=>p.data.themeClass===(dark?'theme-dark':'')));
        ok('底栏与状态栏同步 '+pref+'/'+system,pages.slice(0,3).every(p=>p.tabDark===dark) && front===(dark?'#ffffff':'#000000') && bg===(dark?'#191c22':'#f3f4f7'));
      }
      reader.setPaper({currentTarget:{dataset:{v:'warm'}}});
      ok('米黄纸张同步面板与窗口',bg==='#f3ecd7' && reader.data.rootStyle.includes('--paper-panel:rgba(248,241,221'));
      reader.setTheme({currentTarget:{dataset:{v:'dark'}}});
      ok('夜间清除日间面板配色',!reader.data.rootStyle && bg==='#191c22');
      reader.setTheme({currentTarget:{dataset:{v:'light'}}});
      eq('恢复白天后纸张未丢失',bg,'#f3ecd7');
    } finally {
      wx.setBackgroundColor=oldBg; wx.setNavigationBarColor=oldBar;
      global.App=register; global.getApp=originalGetApp; global.getCurrentPages=getPages;
      net.getJSON=getJSON; store.saveReadingSettings(previous); theme.syncSystem('light');
    }
  }

  /* ===== 汇总 ===== */
  console.log('\n========================================================================');
  console.log('用例 ' + (passed + failures.length) + ' 条，失败 ' + failures.length + ' 条');
  if (failures.length) {
    failures.forEach((f) => console.log('  × ' + f));
    console.log('❌ 运行时体检未通过');
    process.exit(1);
  }
  console.log('✅ 运行时体检通过');
}

main().catch((err) => {
  console.error('运行时体检异常：', err);
  process.exit(1);
});
