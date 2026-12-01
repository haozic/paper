const store = require('../../utils/store.js');
const net = require('../../utils/net.js');
const { MAGAZINES, MAGAZINE_ORDER, DATA_HOST } = require('../../utils/config.js');
const { issueLabel } = require('../../utils/format.js');

/** 包内的目录骨架，作为离线兜底。 */
const CATALOG_SNAPSHOT = require('../../data/mini_catalog.json');

/** 封面图走网络，需要把域名加入 downloadFile 合法域名。 */
const COVERS = {
  qs: DATA_HOST + '/assets/img/cover_qs.jpg',
  hqwg: DATA_HOST + '/assets/img/cover_hqwg.jpg',
  djyj: DATA_HOST + '/assets/img/cover_djyj.jpg',
};

Page({
  data: {
    themeClass: '',
    magazines: [],
    latest: [],
    resume: null,
    online: true,
  },

  onLoad() {
    const settings = store.getReadingSettings();
    this.setData({ themeClass: settings.theme === 'dark' ? 'theme-dark' : '' });
    this.loadData();
    this.loadResume();
  },

  onShow() {
    this.loadResume();
    const app = getApp();
    if (app && app.globalData && app.globalData.indexUpdated) {
      this.loadData();
    }
  },

  onNetworkChange(online) {
    this.setData({ online: online });
  },

  /**
   * 载入三刊计数与最新一期。
   * 线上有 counts.json / latest.json 就用线上的，没有就用包内快照。
   */
  async loadData() {
    const magazines = MAGAZINE_ORDER.map((key) => {
      const conf = MAGAZINES[key];
      const snap = CATALOG_SNAPSHOT.mags.filter((m) => m.key === key)[0] || {};
      return {
        key: key,
        name: conf.name,
        desc: conf.desc,
        cover: COVERS[key] || '',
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
        cover: m.cover,
        articles: counts[m.key] ? counts[m.key].articles : m.articles,
        issues: counts[m.key] ? counts[m.key].issues : m.issues,
      }));
      this.setData({ magazines: merged });
    } catch (e) {
      // 用包内快照的值
    }

    // 最新一期
    try {
      const res = await net.getJSON('data/latest.json', { maxAgeMs: 10 * 60 * 1000 });
      const latest = MAGAZINE_ORDER.filter((k) => res.data && res.data[k]).map((k) => ({
        mag: k,
        magName: MAGAZINES[k].name,
        url: res.data[k].u,
        title: res.data[k].t,
        issueLabel: issueLabel(res.data[k].y, res.data[k].i),
      }));
      this.setData({ latest: latest });
    } catch (e) {
      // 没有最新一期就留空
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
    const url = keys[0];
    const fav = store.getFavorites().filter((f) => f && f.url === url)[0];
    const percent = Math.round((positions[url].ratio || 0) * 100);
    this.setData({
      resume: {
        url: url,
        title: fav ? fav.t : '上次读过的文章',
        percent: percent,
      },
    });
  },

  /**
   * 封面图加载失败（域名没配 downloadFile 合法域名）时退回文字占位。
   */
  onCoverError(e) {
    const key = e.currentTarget.dataset.mag;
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

  openArticle(e) {
    const { mag, url } = e.currentTarget.dataset;
    wx.navigateTo({ url: '/pages/article/article?mag=' + mag + '&url=' + encodeURIComponent(url) });
  },

  openResume() {
    if (!this.data.resume) return;
    const app = getApp();
    wx.navigateTo({
      url: '/pages/article/article?mag=' + (app.globalData.mag || 'qs') + '&url=' + encodeURIComponent(this.data.resume.url),
    });
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/search/search' });
  },

  goAbout() {
    wx.switchTab({ url: '/pages/about/about' });
  },
});
