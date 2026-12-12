const { isDark } = require('../../utils/theme.js');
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

  onShareAppMessage() {
    const { mag } = this.data;
    if (!Object.prototype.hasOwnProperty.call(MAGAZINES, mag)) return require('../../utils/share.js').homeCard();
    return {
      title: MAGAZINES[mag].fullName + ' · 知更助手',
      path: '/pages/catalog/catalog?mag=' + mag,
      imageUrl: '/assets/share/' + mag + '.jpg',
    };
  },

  onResize() {
    this.setData(nav.metrics());
  },

  onLoad(query) {
    const settings = store.getReadingSettings();
    this.setData(Object.assign({ themeClass: isDark(settings.theme) ? 'theme-dark' : '' }, nav.metrics(16)));
    const app = getApp();
    const mag = (query && query.mag) || app.globalData.pendingMag || app.globalData.mag || 'qs';
    if (!Object.prototype.hasOwnProperty.call(MAGAZINES, mag)) {
      app.globalData.pendingMag = null;
      app.globalData.mag = 'qs';
      this.loadCatalog('qs');
      wx.switchTab({ url: '/pages/index/index' });
      return;
    }
    this.setData({ mag: mag, magName: MAGAZINES[mag].name });
    wx.setNavigationBarTitle({ title: MAGAZINES[mag].name });
    this.loadCatalog(mag);
  },

  onShow() {
    tabbar.sync(this, 1, false);
    const app = getApp();
    const mag = app.globalData.pendingMag;
    app.globalData.pendingMag = null;
    if (mag && !Object.prototype.hasOwnProperty.call(MAGAZINES, mag)) {
      app.globalData.mag = 'qs';
      wx.switchTab({ url: '/pages/index/index' });
      return;
    }
    if (mag && mag !== this.data.mag) {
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
    const snapshot = require('../../data/mini_catalog.js').mags.find(item => item.key === mag);
    const preview = snapshot && search.buildCatalog(snapshot.latestArticles);
    const packs = require('../../utils/packs.js');
    const savedCatalog = snapshot && !packs.matches(mag, snapshot) && net.cachedCatalog(conf.metaUrl);
    if (savedCatalog) {
      this.displayCatalog(savedCatalog, false);
    } else if (preview && preview.length) {
      const year = preview[0];
      const issue = year.issues[0];
      year.open = issue.open = true;
      this.sectionsByIssue = new Map([[year.year + '-' + issue.issue, issue.sections]]);
      this.setData({ years: preview, totalArticles:snapshot.articles, totalIssues:snapshot.issues,
        loading:false, preview:true, stale:false, error:'' });
    } else this.setData({ loading:true, showLoadingHint:false, error:'' });
    this.loadingTimer = setTimeout(() => this.setData({ showLoadingHint: true }), 650);
    try {
      const pack = await packs.load(mag);
      if (requestId !== this.catalogRequest) return;
      const cached = (!pack || !packs.matches(mag, pack)) && net.cachedCatalog(conf.metaUrl);
      if (!savedCatalog && (cached || pack)) this.displayCatalog(cached || pack.meta, false);
      if (pack) {
        const versions = await net.getJSON('data/reader/versions.json', {maxAgeMs:60000, forceRefresh});
        if (requestId !== this.catalogRequest) return;
        if (!versions.stale) require('../../utils/issue-state.js').update(versions.data);
        if (!forceRefresh && packs.matches(mag, pack)) return;
      }
      const res = await net.getJSON(conf.metaUrl, { timeout: 30000, maxAgeMs: 300000, forceRefresh });
      if (requestId !== this.catalogRequest) return;
      this.displayCatalog(res.data, res.stale);
    } catch (err) {
      if (requestId !== this.catalogRequest) return;
      this.setData({
        loading: false,
        stale: !!this.data.years.length,
        error: this.data.years.length ? '' : (err && err.message) || '网络不可用，且本地没有缓存',
      });
    } finally {
      if (requestId === this.catalogRequest) clearTimeout(this.loadingTimer);
    }
  },

  displayCatalog(meta, stale) {
      const years = search.buildCatalog(meta);
      this.sectionsByIssue = new Map();
      years.forEach((year) => year.issues.forEach((issue) => {
        issue.catalogOnly = !issue.sections.some((section) => section.items.some((article) => article.h));
        this.sectionsByIssue.set(year.year + '-' + issue.issue, issue.sections);
        issue.sections = [];
      }));
      // 默认展开第一年的第一期
      if (years.length) {
        const prior = this.data.preview && this.data.years[0];
        years[0].open = prior && prior.year === years[0].year ? prior.open : true;
        const first = years[0].issues[0];
        if (first) {
          const previousIssue = prior && prior.year === years[0].year && prior.issues[0];
          first.open = previousIssue && previousIssue.issue === first.issue ? previousIssue.open : true;
          first.sections = this.sectionsByIssue.get(years[0].year + '-' + first.issue);
        }
      }
      // 期数是全部年份的期次总数，不是年份数
      let totalIssues = 0;
      years.forEach((y) => { totalIssues += y.issues.length; });
      this.setData({
        preview: false,
        years: years,
        totalArticles: meta.length,
        totalIssues: totalIssues,
        loading: false,
        stale: !!stale,
      });
  },

  onUnload() {
    clearTimeout(this.loadingTimer);
    this.catalogRequest++;
  },

  toggleYear(e) {
    const year = e.currentTarget.dataset.year;
    const index = this.data.years.findIndex((row) => row.year === year);
    if (index >= 0) this.setData({ ['years[' + index + '].open']: !this.data.years[index].open });
  },

  toggleIssue(e) {
    const { year, issue } = e.currentTarget.dataset;
    const y = this.data.years.findIndex((row) => row.year === year);
    if (y < 0) return;
    const i = this.data.years[y].issues.findIndex((row) => row.issue === issue);
    if (i < 0) return;
    const open = !this.data.years[y].issues[i].open;
    if (open) require('../../utils/issue-state.js').visit(this.data.mag, year, issue);
    const path = 'years[' + y + '].issues[' + i + ']';
    this.setData({ [path + '.open']: open, [path + '.sections']: open ? this.sectionsByIssue.get(year + '-' + issue) : [] });
  },

  openArticle(e) {
    const url = e.currentTarget.dataset.url;
    net.readArticle(this.data.mag, url).catch(() => {});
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
