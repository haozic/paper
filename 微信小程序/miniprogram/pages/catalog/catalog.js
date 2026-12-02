const net = require('../../utils/net.js');
const store = require('../../utils/store.js');
const search = require('../../utils/search.js');
const { MAGAZINES } = require('../../utils/config.js');
const nav = require('../../utils/nav.js');
const tabbar = require('../../utils/tabbar.js');

Page({
  data: {
    themeClass: '',
    headingTop: 24, headingRight: 108,
    mag: 'qs',
    magName: '求是',
    years: [],
    totalArticles: 0,
    totalIssues: 0,
    loading: true,
    error: '',
    stale: false,
  },

  onResize() {
    this.setData(nav.metrics());
  },

  onLoad(query) {
    const settings = store.getReadingSettings();
    this.setData(Object.assign({ themeClass: settings.theme === 'dark' ? 'theme-dark' : '' }, nav.metrics(16)));
    const app = getApp();
    const mag = (query && query.mag) || app.globalData.pendingMag || app.globalData.mag || 'qs';
    this.setData({ mag: mag, magName: MAGAZINES[mag].name });
    wx.setNavigationBarTitle({ title: MAGAZINES[mag].name });
    this.loadCatalog(mag);
  },

  onShow() {
    tabbar.sync(this, 1, false);
    const app = getApp();
    const mag = app.globalData.pendingMag;
    if (mag && mag !== this.data.mag) {
      app.globalData.pendingMag = null;
      this.setData({
        mag: mag,
        magName: MAGAZINES[mag].name,
        years: [],
        loading: true,
        error: '',
      });
      wx.setNavigationBarTitle({ title: MAGAZINES[mag].name });
      this.loadCatalog(mag);
    }
  },

  /**
   * 载入某刊目录。
   * @param {string} mag 刊物代号
   */
  async loadCatalog(mag, forceRefresh) {
    const conf = MAGAZINES[mag];
    if (!conf) return;
    const requestId = (this.catalogRequest || 0) + 1;
    this.catalogRequest = requestId;
    clearTimeout(this.loadingTimer);
    this.setData({ loading: true, showLoadingHint: false, error: '' });
    this.loadingTimer = setTimeout(() => this.setData({ showLoadingHint: true }), 650);
    try {
      const res = await net.getJSON(conf.metaUrl, { timeout: 30000, maxAgeMs: 300000, forceRefresh });
      if (requestId !== this.catalogRequest) return;
      const meta = res.data || [];
      const years = search.buildCatalog(meta);
      // 默认展开第一年的第一期
      if (years.length) {
        years[0].open = true;
        if (years[0].issues.length) years[0].issues[0].open = true;
      }
      // 期数是全部年份的期次总数，不是年份数
      let totalIssues = 0;
      years.forEach((y) => { totalIssues += y.issues.length; });
      this.setData({
        years: years,
        totalArticles: meta.length,
        totalIssues: totalIssues,
        loading: false,
        stale: !!res.stale,
      });
    } catch (err) {
      if (requestId !== this.catalogRequest) return;
      this.setData({
        loading: false,
        error: (err && err.message) || '网络不可用，且本地没有缓存',
      });
    } finally {
      if (requestId === this.catalogRequest) clearTimeout(this.loadingTimer);
    }
  },

  onUnload() {
    clearTimeout(this.loadingTimer);
    this.catalogRequest++;
  },

  jumpYear(e) {
    const index = Number(e.detail.value);
    const year = this.data.years[index];
    if (!year) return;
    this.setData({ ['years[' + index + '].open']: true }, () => {
      wx.pageScrollTo({ selector: '#year-' + year.year, offsetTop: -(this.data.headingTop + 44 + 8), duration: 200 });
    });
  },

  toggleYear(e) {
    const year = e.currentTarget.dataset.year;
    const years = this.data.years.map((y) => {
      if (y.year !== year) return y;
      const copy = Object.assign({}, y);
      copy.open = !y.open;
      return copy;
    });
    this.setData({ years: years });
  },

  toggleIssue(e) {
    const { year, issue } = e.currentTarget.dataset;
    const years = this.data.years.map((y) => {
      if (y.year !== year) return y;
      const copy = Object.assign({}, y);
      copy.issues = y.issues.map((it) => {
        if (it.issue !== issue) return it;
        const ic = Object.assign({}, it);
        ic.open = !it.open;
        return ic;
      });
      return copy;
    });
    this.setData({ years: years });
  },

  openArticle(e) {
    const url = e.currentTarget.dataset.url;
    wx.navigateTo({ url: '/pages/article/article?mag=' + this.data.mag + '&url=' + encodeURIComponent(url) });
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/search/search?mag=' + this.data.mag });
  },

  goAbout() {
    wx.navigateTo({ url: '/pages/about/about' });
  },

  reload() {
    this.loadCatalog(this.data.mag);
  },

  onPullDownRefresh() {
    this.loadCatalog(this.data.mag, true).then(() => {
      wx.stopPullDownRefresh();
    }).catch(() => {
      wx.stopPullDownRefresh();
    });
  },
});
