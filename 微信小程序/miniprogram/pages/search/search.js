const { syncPage } = require('../../utils/theme.js');
const net = require('../../utils/net.js');
const store = require('../../utils/store.js');
const search = require('../../utils/search.js');
const { MAGAZINES, SHELF_ORDER, PAGE_SIZE, BODY_YEAR_SPAN } = require('../../utils/config.js');
const { issueLabel, formatBytes } = require('../../utils/format.js');
const { findPassage } = require('../../utils/render.js');
const nav = require('../../utils/nav.js');

Page({
  data: {
    keyboardHeight: 0,
    themeClass: '',
    navTop: 24,
    query: '',
    focus: false,
    scope: 'all',
    match: 'title',
    scopes: [{ v: 'all', name: '全部' }].concat(
      SHELF_ORDER.map((k) => ({ v: k, name: MAGAZINES[k].name }))),
    matches: [{ v: 'title', name: '标题' }, { v: 'all', name: '标题与正文' }, { v: 'body', name: '正文' }],
    groups: [],
    results: [],
    status: '',
    loading: false,
    searchError: false, searched: false,
    bodyAction: '',
    bodyHint: '',
    bodyRunning: false,
    bodyDone: 0,
    bodyTotal: 0,
    page: 1,
    pageCount: 1,
  },

  onShow() { syncPage(this,store.getReadingSettings().theme); },

  onNetworkChange() {
    if (this.bodyIssues && this.bodyIssues.length) this.updateBodyAction();
  },

  onKeyboardHeight(e) { this.setData({keyboardHeight:e.detail.height || 0}); },
  onReachBottom() {
    if (this.data.bodyRunning || this.data.results.length >= 120 || this.data.page >= this.data.pageCount) return;
    this.appendResults = true;
    this.nextPage();
    this.appendResults = false;
  },
  onUnload() { this.token++; },

  onResize() { this.setData(nav.metrics()); },

  onLoad(query) {
    this.setData(Object.assign({focus:true},nav.metrics()));
    if (query && query.mag && MAGAZINES[query.mag]) {
      this.setData({ scope: query.mag });
    }
    this.meta = null;
    this.shards = {};
    this.passages = Object.create(null);
    this.token = 0;
    this.bodyCursor = 0;
    this.failedIssues = new Map();
    this.bodyKey = '';
    this.bodyIssues = [];
  },

  onInput(e) {
    const query = e.detail.value;
    const changed = query !== this.data.query;
    this.setData({ query: query });
    if (changed) this.clearResults();
  },

  clearResults() {
    this.setData({ loading: false, groups: [], results: [], searchError: false, searched: false, status: '', page: 1 });
    this.resetBody();
  },

  clearQuery() {
    this.setData({ query: '', focus: true });
    this.clearResults();
  },

  openGroup(e) {
    const mag = e.currentTarget.dataset.mag;
    if (!MAGAZINES[mag]) return;
    this.setData({ scope: mag, match: 'title', groups: [], results: [], page: 1 });
    return this.doSearch();
  },

  setScope(e) {
    const v = e.currentTarget.dataset.v;
    this.setData({ scope: v, groups: [], results: [], searchError: false, searched: false, status: '', page: 1 });
    this.resetBody();
    if (this.data.query) this.doSearch();
  },

  setMatch(e) {
    const v = e.currentTarget.dataset.v;
    this.setData({ match: v, groups: [], results: [], searchError: false, searched: false, status: '', page: 1 });
    this.resetBody();
    if (this.data.query) this.doSearch();
  },

  /**
   * 换关键词或换范围时，正文搜索的断点要重置。
   */
  resetBody() {
    this.bodyKey = '';
    this.bodyCursor = 0;
    this.failedIssues = new Map();
    this.bodyIssues = [];
    this.shards = {};
    this.passages = Object.create(null);
    this.token++;
    this.setData({ failedCount: 0, bodyRunning: false, bodyAction: '', bodyHint: '', bodyDone: 0, bodyTotal: 0 });
  },

  /**
   * 执行检索。
   */
  async doSearch() {
    const query = (this.data.query || '').trim();
    if (!query) {
      this.clearResults();
      return;
    }
    if (wx.hideKeyboard) wx.hideKeyboard();
    this.setData({ focus: false });
    if (this.bodyKey === this.data.query + '|' + this.data.scope + '|' + this.data.match) {
      this.setData({ page: 1 });
      this.refreshBodyResults();
      return;
    }
    this.token++;
    const token = this.token;
    this.setData({ loading: true, searchError: false, searched: false, groups: [], results: [], status: '' });

    try {
      if (this.data.scope === 'all') {
        // 跨刊：只匹配标题，走全局索引
        const [index, papers] = await Promise.all([
          search.loadIndex(), require('../../utils/studytimes.js').metadata().catch(() => []),
        ]);
        if (token !== this.token) return;
        const hits = search.searchTitles(index, query);
        const q = query.toLowerCase();
        for (const a of papers) if (a.t.toLowerCase().includes(q)) hits.push({...a, m:'studytimes'});
        const groups = search.groupCrossMagResults(hits).map((group) => ({
          mag: group.mag,
          name: group.name,
          count: group.count,
          items: group.items.slice(0, 6).map(a => ({...a, titleParts:this.highlightTitle(a.t), label:issueLabel(a.y,a.i,a.m)})),
          more: group.count > 6,
        }));
        this.setData({
          groups: groups,
          results: [],
          loading: false,
          searched: true,
          page: 1,
          pageCount: 1,
          status: '找到 ' + hits.length + ' 篇 · ' + (papers.partial ? '学习时报仅搜索本机部分索引' : papers.length ? '全部刊物' : '学习时报索引暂不可用'),
        });
        this.resetBody();
        return;
      }

      // 单刊
      const conf = MAGAZINES[this.data.scope];
      const meta = await this.loadMeta(conf);
      if (token !== this.token) return;
      this.meta = meta;
      this.metaMag = conf.metaUrl;

      const q = query.toLowerCase();
      let hits = search.searchMeta(meta, q);
      if (this.data.match === 'body') hits = [];
      hits.sort((a, b) => (b.y - a.y) || (b.i - a.i));

      this.setData({ loading: false, searched: true, groups: [], page: 1 });
      // 正文搜索要先备好期次表，状态行里的「已加载 X/Y 期」才不是 0/0
      if (this.data.match !== 'title') {
        this.prepareBodySearch();
      } else {
        this.resetBody();
      }
      this.applyHits(hits, true);
    } catch (err) {
      if (token !== this.token) return;
      this.setData({ loading: false, searched: true, searchError: true, status: '检索失败：' + ((err && err.message) || '网络不可用') });
    }
  },

  /**
   * 载入某刊目录（走缓存）。
   * @param {object} conf 刊物配置
   * @returns {Promise<Array>} 目录
   */
  async loadMeta(conf) {
    if (conf.key === 'studytimes') return require('../../utils/studytimes.js').metadata();
    if (this.meta && this.metaMag === conf.metaUrl) return this.meta;
    try {
      const res = await net.getJSON(conf.metaUrl, {timeout:30000, maxAgeMs:300000});
      return res.data || [];
    } catch (err) {
      if (!err.network) throw err;
      const snapshot = search.loadSnapshot();
      if (!snapshot) throw err;
      return snapshot.rows.filter(row => row[0] === conf.key)
        .map(row => ({y:row[1], i:row[2], t:row[3], u:row[4], h:true}));
    }
  },

  /**
   * 把命中条目整理成可渲染的列表。
   * @param {Array} hits 命中条目
   * @returns {Array}
   */
  highlightTitle(title) {
    const q=(this.data.query || '').trim();
    if (!q) return [{text:title,hit:false}];
    const parts=[]; let cursor=0, at;
    while ((at=title.toLowerCase().indexOf(q.toLowerCase(),cursor))>=0) {
      if(at>cursor) parts.push({text:title.slice(cursor,at),hit:false});
      parts.push({text:title.slice(at,at+q.length),hit:true}); cursor=at+q.length;
    }
    if(cursor<title.length) parts.push({text:title.slice(cursor),hit:false});
    return parts.map((part, offset) => ({...part, offset}));
  },
  jumpPage(e) {
    const page = Math.max(1, Math.min(this.data.pageCount, parseInt(e.detail.value, 10) || 1));
    if (page === this.data.page) return;
    this.setData({page}); this.refreshBodyResults();
    wx.pageScrollTo({scrollTop:0,duration:0});
  },
  paginate(hits) {
    const start = (this.data.page - 1) * PAGE_SIZE;
    const page = hits.slice(start, start + PAGE_SIZE);
    return page.map((a) => ({
      mag: this.data.scope,
      url: a.u,
      title: a.t,
      titleParts:this.highlightTitle(a.t),
      author: a.a || '',
      section: a.s || '',
      year: a.y,
      issue: a.i,
      issueLabel: issueLabel(a.y, a.i, this.data.scope),
      hasBody: !!a.h,
      passage: this.passages[a.u] || null,
    }));
  },

  /**
   * 套用一批命中结果。
   * @param {Array} hits 命中条目
   * @param {boolean} resetPage 是否回到第一页
   */
  applyHits(hits, resetPage) {
    if (resetPage) this.setData({ page: 1 });
    const count = hits.length;
    this.setData({
      results: this.appendResults ? this.data.results.concat(this.paginate(hits)) : this.paginate(hits),
      pageCount: Math.max(1, Math.ceil(count / PAGE_SIZE)),
    });
    this.setData({ status: this.buildStatus(count) });
  },

  /**
   * 状态行文案。
   * @param {number} count 命中条数
   * @returns {string}
   */
  buildStatus(count) {
    const base = '找到 ' + count + ' 篇 · ' + MAGAZINES[this.data.scope].name + (this.meta && this.meta.partial ? '（部分索引）' : '');
    if (this.data.match === 'title') return base;
    return base + ' · 正文已加载 ' + this.data.bodyDone + '/' + this.bodyIssues.length + ' 期';
  },

  /**
   * 正文搜索的准备：算好期次表、窗口与预计流量。
   */
  prepareBodySearch() {
    const key = this.data.query + '|' + this.data.scope + '|' + this.data.match;
    if (key !== this.bodyKey) {
      this.bodyKey = key;
      this.bodyCursor = 0;
      this.failedIssues = new Map();
      this.shards = {};
      this.passages = Object.create(null);
    }
    this.bodyIssues = search.listBodyIssues(this.meta || []);
    this.updateBodyAction();
  },

  /**
   * 正文搜索按钮的四种形态（与网站一致）：
   *   ① 开始搜正文（近 N 年 X 期 · 约 Y MB）
   *   ② 继续搜索更早年份（a–b 年 · 约 Y MB）
   *   ③ 正在加载正文…（已处理 X/Y 期）
   *   ④ 本刊正文已全部搜索完毕
   */
  updateBodyAction() {
    this.setData({offlineSearch:net.offline()});
    if (this.data.bodyRunning) {
      this.setData({
        bodyAction: '',
        bodyHint: '正在加载正文…（已处理 ' + this.data.bodyDone + '/' + this.data.bodyTotal + ' 期）',
      });
      return;
    }
    const total = this.bodyIssues.length;
    const cursor = Math.min(this.bodyCursor, total);
    if (cursor >= total && this.failedIssues.size) {
      this.setData({ bodyAction: '', bodyHint: (net.offline() ? '离线搜索完成，已搜 ' : '已搜 ') + this.data.bodyDone + '/' + total + ' 期' });
      return;
    }
    if (cursor >= total) {
      this.setData({ bodyAction: '', bodyHint: '本刊正文已全部搜索完毕（' + total + ' 期）' });
      return;
    }
    const rest = this.bodyIssues.slice(cursor);
    const win = this.data.scope === 'studytimes' ? rest.slice(0,12) : search.pickBodyWindow(rest, BODY_YEAR_SPAN);
    const names = net.cachedIssueNames();
    const missing = win.filter(it => !net.hasIssue(names, this.data.scope, it.y, it.i));
    const bytes = missing.length ? search.estimateBodyBytes(this.data.scope, missing) : 0;
    if (net.offline()) {
      const count = rest.filter(it => net.hasIssue(names, this.data.scope, it.y, it.i)).length;
      this.setData({bodyAction:count ? '搜索本机已保存的正文' : '',
        bodyHint:'当前离线 · 剩余 ' + rest.length + ' 期中，本机可搜 ' + count + ' 期'});
      return;
    }
    if (this.data.scope === 'studytimes') {
      this.setData({bodyAction:(cursor ? '继续搜索 ' : '搜索最近 ') + win.length + ' 期正文',
        bodyHint:'已搜 ' + this.data.bodyDone + '/' + total + ' 期 · 已保存的正文优先在本机搜索'});
      return;
    }
    if (cursor === 0) {
      this.setData({
        bodyAction: '开始搜正文（近 ' + BODY_YEAR_SPAN + ' 年 ' + win.length + ' 期 · 约 ' + formatBytes(bytes) + '）',
        bodyHint: '已保存的期次直接在本机搜索，仅下载缺少的正文。',
      });
    } else {
      this.setData({
        bodyAction: '继续搜索更早年份（' + win[0].y + '–' + win[win.length - 1].y + ' 年 · 约 ' + formatBytes(bytes) + '）',
        bodyHint: '已搜 ' + this.data.bodyDone + '/' + total + ' 期，命中结果会保留。',
      });
    }
  },

  /**
   * 开始（继续）正文搜索。
   */
  async startBodySearch(event) {
    if (this.data.bodyRunning) return;
    if (!this.bodyIssues.length) this.prepareBodySearch();
    const total = this.bodyIssues.length;
    const cursor = Math.min(this.bodyCursor, total);
    const retry = !!(event && event.currentTarget && event.currentTarget.dataset.retry);
    const rest = retry ? Array.from(this.failedIssues.values()) : this.bodyIssues.slice(cursor);
    if (!rest.length) {
      this.updateBodyAction();
      return;
    }
    const localOnly = net.offline();
    const names = localOnly && net.cachedIssueNames();
    const paper = this.data.scope === 'studytimes';
    let win = retry ? rest : search.pickBodyWindow(rest, BODY_YEAR_SPAN);
    if (paper) win = rest.slice(0, 12);
    if (localOnly) {
      const available = rest.filter(it => net.hasIssue(names, this.data.scope, it.y, it.i));
      win = paper ? available.slice(0, 12) : available;
      if (paper && !retry) {
        const skipped = win.length ? rest.indexOf(win[win.length - 1]) + 1 : rest.length;
        for (const it of rest.slice(0, skipped)) {
          if (!win.includes(it)) this.failedIssues.set(it.y + '-' + it.i, it);
        }
        this.bodyCursor += skipped - win.length;
      }
    }

    if (localOnly && !retry && !paper) {
      for (const it of rest) {
        if (!net.hasIssue(names, this.data.scope, it.y, it.i)) this.failedIssues.set(it.y + '-' + it.i, it);
      }
      this.bodyCursor = total;
      this.setData({failedCount:this.failedIssues.size});
    }
    this.token++;
    const token = this.token;
    this.setData({ bodyRunning: true, bodyTotal: total, bodyDone: Object.keys(this.shards).length });
    this.updateBodyAction();
    await this.runBodySearch(token, win, retry || (localOnly && !paper));
  },

  /**
   * 跑一个窗口的期次：每批 6 期并发加载，每批完成即刷新结果。
   * @param {number} token 本次搜索的令牌，用于作废过期批次
   * @param {Array} win 窗口内的期次
   * @param {boolean} retry 是否重试失败期次
   */
  async runBodySearch(token, win, retry) {
    const conf = MAGAZINES[this.data.scope];
    const BATCH = 6;

    for (let k = 0; k < win.length; k += BATCH) {
      if (token !== this.token) return;
      const batch = win.slice(k, k + BATCH);
      await Promise.all(batch.map((it) => search.loadIssueShard(conf.key, it.y, it.i).then((shard) => {
        if (token !== this.token) return;
        const key = it.y + '-' + it.i;
        if (conf.key === 'studytimes') {
          const query=(this.data.query || '').trim().toLowerCase();
          for (const a of this.meta || []) {
            if (a.y !== it.y || a.i !== it.i || !shard[a.u]) continue;
            this.passages[a.u]=findPassage(shard[a.u],a.t,query);
          }
          this.shards[key] = true;
        } else this.shards[key] = shard;
        this.failedIssues.delete(key);
      }).catch(() => {
        if (token === this.token) this.failedIssues.set(it.y + '-' + it.i, it);
      })));
      if (token !== this.token) return;
      if (!retry) this.bodyCursor += batch.length;
      this.setData({ bodyDone: Object.keys(this.shards).length, failedCount: this.failedIssues.size });
      this.refreshBodyResults();
      this.updateBodyAction();
    }
    this.setData({ bodyRunning: false });
    this.updateBodyAction();
  },

  /**
   * 用已加载的正文重新匹配并刷新结果。
   */
  refreshBodyResults() {
    const query = (this.data.query || '').trim().toLowerCase();
    if (!query || !this.meta) return;
    const wantBody = this.data.match !== 'title';
    const wantTitle = this.data.match !== 'body';
    const hits = [];
    for (let i = 0; i < this.meta.length; i++) {
      const a = this.meta[i];
      if (!a) continue;
      let hit = false;
      if (wantTitle) {
        const text = ((a.t || '') + ' ' + (a.a || '') + ' ' + (a.s || '')).toLowerCase();
        if (text.indexOf(query) >= 0) hit = true;
      }
      if (wantBody && a.h) {
        const shard = this.shards[a.y + '-' + a.i];
        const body = shard && shard[a.u];
        if (body && this.passages[a.u] === undefined) {
          this.passages[a.u] = findPassage(body, a.t, query);
        }
        if (this.passages[a.u]) hit = true;
      }
      if (hit) hits.push(a);
    }
    hits.sort((a, b) => (b.y - a.y) || (b.i - a.i));
    this.applyHits(hits, false);
  },

  /**
   * 停止正文搜索：作废当前批次，保留已命中结果与断点。
   */
  stopBodySearch() {
    if (!this.data.bodyRunning) return;
    this.token++;
    this.setData({ bodyRunning: false });
    this.updateBodyAction();
  },

  prevPage() {
    if (this.data.page <= 1) return;
    this.jumpPage({detail:{value:this.data.page - 1}});
  },

  nextPage() {
    if (this.data.page >= this.data.pageCount) return;
    if (!this.appendResults) return this.jumpPage({detail:{value:this.data.page + 1}});
    this.setData({ page: this.data.page + 1 });
    this.refreshBodyResults();
  },

  openArticle(e) {
    const { url, mag } = e.currentTarget.dataset;
    const m = mag || this.data.scope;
    const passage = this.passages[url];
    const target = passage ? '&find=' + encodeURIComponent(passage.match) + '&paragraph=' + passage.id : '';
    wx.navigateTo({ url: '/pages/article/article?mag=' + m + '&url=' + encodeURIComponent(url) + target });
  },
});
