const { isDark } = require('../../utils/theme.js');
const store = require('../../utils/store.js');
const net = require('../../utils/net.js');
const { MAGAZINES, MAGAZINE_ORDER } = require('../../utils/config.js');
const nav = require('../../utils/nav.js');
const tabbar = require('../../utils/tabbar.js');
const covers = require('../../utils/covers.js');

/** 包内的目录骨架，作为离线兜底。 */
const CATALOG_SNAPSHOT = require('../../data/mini_catalog.js');

Page({
  onShareAppMessage: require('../../utils/share.js').homeCard,

  data: {
    themeClass: '',
    headingTop: 24, headingRight: 108,
    magazines: [],
    resume: null,
    online: true,
  },

  onResize() {
    this.setData(nav.metrics());
  },

  onLoad() {
    this.covers = covers.getCached();
    const settings = store.getReadingSettings();
    this.setData(Object.assign({ themeClass: isDark(settings.theme) ? 'theme-dark' : '' }, nav.metrics()));
    this.loadData();
  },

  async refreshIssues() {
    const issues = require('../../utils/issue-state.js');
    const saved = issues.state();
    this.setData({ badges: Object.fromEntries(Object.keys(saved).map(k => [k, saved[k].number > saved[k].seen])) });
    try {
      const result = await net.getJSON('data/reader/versions.json', { maxAgeMs: 60000 });
      if (!result.stale) this.setData({ badges: issues.update(result.data) });
    } catch (err) { /* 离线时使用上次状态 */ }
  },

  onShow() {
    const reminder = require('../../utils/notebook.js').status();
    this.setData({backupReminder:reminder.remind});
    if (getApp().globalData.coversCleared) {
      getApp().globalData.coversCleared = false;
      this.covers = covers.getCached();
      this.setData({magazines:this.data.magazines.map(m => ({...m,cover:this.covers[m.key] || ''}))});
    }
    this.refreshIssues();
    tabbar.sync(this, 0, true);
    this.loadResume();
    this.loadCovers();
    const app = getApp();
    if (app && app.globalData && app.globalData.indexUpdated) {
      app.globalData.indexUpdated = false;
      this.loadData();
    }
  },

  onNetworkChange(online) {
    this.setData({ online: online });
    if (online) this.loadCovers();
  },

  loadCovers() {
    if (this.coverPromise) return;
    this.coverPromise = covers.ensure((key, path) => {
      this.covers[key] = path;
      this.setData({ magazines: this.data.magazines.map((m) =>
        m.key === key ? Object.assign({}, m, { cover: path }) : m) });
    }).then(() => { this.coverPromise = null; }, () => { this.coverPromise = null; });
  },

  /**
   * 载入三刊计数；网络不可用时使用包内目录快照。
   */
  async loadData() {
    const magazines = MAGAZINE_ORDER.map((key) => {
      const conf = MAGAZINES[key];
      const snap = CATALOG_SNAPSHOT.mags.filter((m) => m.key === key)[0] || {};
      return {
        key: key,
        name: conf.name,
        desc: conf.desc,
        cover: this.covers[key] || '',
        articles: snap.articles || 0,
        issues: snap.issues || 0,
      };
    });
    this.setData({ magazines: magazines });

    // 计数（很小，失败不影响页面）
    try {
      const res = await net.getJSON('data/counts.json', { maxAgeMs: 10 * 60 * 1000 });
      const counts = res.data || {};
      const merged = magazines.map((m) => ({
        key: m.key,
        name: m.name,
        desc: m.desc,
        cover: this.covers[m.key] || '',
        articles: counts[m.key] ? counts[m.key].articles : m.articles,
        issues: counts[m.key] ? counts[m.key].issues : m.issues,
      }));
      this.setData({ magazines: merged });
    } catch (e) {
      // 用包内快照的值
    }

  },

  /**
   * 找出最近读过的一篇，首页给一个「继续阅读」入口。
   */
  loadResume() {
    const positions = store.getPositions();
    const keys = Object.keys(positions).filter((k) => positions[k] && positions[k].ratio > 0.02 && positions[k].ratio < 0.98);
    if (!keys.length) {
      this.setData({ resume: null });
      return;
    }
    keys.sort((a, b) => (positions[b].ts || 0) - (positions[a].ts || 0));
    for (const url of keys) {
      const entry = positions[url];
      if (entry.mag && entry.title && MAGAZINES[entry.mag]) {
        this.setData({ resume: { url, mag: entry.mag, title: entry.title, percent: Math.round(entry.ratio * 100) } });
        return;
      }
      const fav = store.getFavorites().filter((f) => f && f.url === url)[0];
      const legacy = fav || require('../../data/mini_index.js').rows.find(row => row[4] === url);
      if (!legacy) continue;
      const percent = Math.round(entry.ratio * 100);
      this.setData({
        resume: {
          url: url,
          title: fav ? fav.t : legacy[3],
          mag: fav ? fav.mag : legacy[0],
          percent: percent,
        },
      });
      return;
    }
    this.setData({ resume: null });
  },

  /**
   * 缓存文件失效时退回文字占位，下次进首页会重新下载。
   */
  onCoverError(e) {
    const key = e.currentTarget.dataset.mag;
    covers.invalidate(key);
    delete this.covers[key];
    const list = this.data.magazines.map((m) => (m.key === key ? Object.assign({}, m, { cover: '' }) : m));
    this.setData({ magazines: list });
  },

  openMagazine(e) {
    const mag = e.currentTarget.dataset.mag;
    const app = getApp();
    app.globalData.mag = mag;
    // tabBar 页之间不能带参数，用全局态把刊物交给目录页
    app.globalData.pendingMag = mag;
    wx.switchTab({ url: '/pages/catalog/catalog' });
  },

  openResume() {
    if (!this.data.resume) return;
    wx.navigateTo({
      url: '/pages/article/article?mag=' + this.data.resume.mag + '&url=' + encodeURIComponent(this.data.resume.url) + '&resume=1',
    });
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/search/search' });
  },

  goFavorites() {
    wx.switchTab({ url: '/pages/favorites/favorites' });
  },

  goSettings() {
    wx.navigateTo({ url: '/pages/settings/settings' });
  },
});
