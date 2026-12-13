const { isDark } = require('../../utils/theme.js');
const net = require('../../utils/net.js');
const store = require('../../utils/store.js');
const search = require('../../utils/search.js');
const { MAGAZINES } = require('../../utils/config.js');
const nav = require('../../utils/nav.js');
const tabbar = require('../../utils/tabbar.js');
const covers = require('../../utils/covers.js');
function wideWindow(size) {
  const info = size || (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync());
  return info.windowWidth >= 768;
}

Page({
  data: {
    themeClass: require('../../utils/theme.js').initialClass(),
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

  onResize(e) {
    const wide = wideWindow(e && e.size);
    const entering = wide && !this.data.wide;
    this.setData({...nav.metrics(),wide});
    if (entering) this.refreshCover();
  },
  refreshCover() {
    const mag = this.data.mag;
    if (!this.data.wide) return;
    this.setData({cover:covers.getCached()[mag] || ''});
    covers.ensure((key, path) => {
      if (!this.closed && key === this.data.mag) this.setData({cover:path});
    }, [mag]).catch(() => {});
  },
  coverFailed(e) {
    if (this.data.cover !== e.currentTarget.dataset.path) return;
    covers.invalidate(this.data.mag);
    this.setData({cover:''});
  },
  jumpLatest() {
    this.edition = null;
    const year = this.data.years[0], issue = year && year.issues[0];
    if (!issue) return;
    const sections = this.sectionsByIssue.get(year.year+'-'+issue.issue);
    require('../../utils/issue-state.js').visit(this.data.mag,year.year,issue.issue);
    this.setData({'years[0].open':true,'years[0].issues[0].open':true,'years[0].issues[0].sections':sections || []});
    wx.pageScrollTo({scrollTop:0,duration:220});
  },

  prepareCatalog(mag, ready) {
    const themeClass = isDark(store.getReadingSettings().theme) ? 'theme-dark' : '';
    if (this.data.mag !== mag) {
      this.edition = null;
      this.setData({mag,magName:MAGAZINES[mag].name,themeClass,error:''});
      this.loadCatalog(mag);
    }
    // 排在目录首屏数据之后，提交完视图再切换窗口。
    this.setData({themeClass},ready);
  },

  onLoad(query) {
    tabbar.mountCatalog(this);
    this.edition = query && /^\d{6}$/.test(query.edition) ? Number(query.edition) : null;
    const settings = store.getReadingSettings();
    this.setData(Object.assign({ wide:wideWindow(),themeClass: isDark(settings.theme) ? 'theme-dark' : '' }, nav.metrics(16)));
    const app = getApp();
    const mag = (query && query.mag) || app.globalData.pendingMag || app.globalData.mag || 'qs';
    if (!Object.prototype.hasOwnProperty.call(MAGAZINES, mag)) {
      app.globalData.pendingMag = null;
      app.globalData.mag = 'qs';
      this.loadCatalog('qs');
      tabbar.openMain(0);
      return;
    }
    this.setData({ mag: mag, magName: MAGAZINES[mag].name });
    wx.setNavigationBarTitle({ title: MAGAZINES[mag].name });
    this.loadCatalog(mag);
  },

  onShow() {
    this.setData({wide:wideWindow()});
    tabbar.sync(this, -1, false);
    const app = getApp();
    const mag = app.globalData.pendingMag;
    app.globalData.pendingMag = null;
    if (mag && !Object.prototype.hasOwnProperty.call(MAGAZINES, mag)) {
      app.globalData.mag = 'qs';
      tabbar.openMain(0);
      return;
    }
    if (mag && mag !== this.data.mag) {
      this.edition = null;
      this.setData({
        mag: mag,
        magName: MAGAZINES[mag].name,
        error: '',
      });
      wx.setNavigationBarTitle({ title: MAGAZINES[mag].name });
      this.loadCatalog(mag);
    } else {
      const head = this.data.years[0];
      const known = require('../../utils/issue-state.js').state()[this.data.mag];
      if (mag && head && head.issues.length && known && known.number > Number(head.year)*100 + Number(head.issues[0].issue)) {
        this.edition = null;
        this.loadCatalog(mag,true);
      } else this.refreshCover();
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
    this.refreshCover();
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
      if (pack || this.data.wide || this.edition) {
        const versions = await net.getJSON('data/reader/versions.json', {maxAgeMs:60000, forceRefresh}).catch(() => null);
        if (requestId !== this.catalogRequest) return;
        if (versions && !versions.stale) {
          require('../../utils/issue-state.js').update(versions.data);
          this.refreshCover();
        }
        if (pack && !forceRefresh && packs.matches(mag, pack) && !this.edition) return;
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
      let selector;
      if (this.edition) {
        const target = years.find(y => Number(y.year) === Math.floor(this.edition/100));
        const issue = target && target.issues.find(i => i.issue === this.edition%100);
        if (issue) {
          years.forEach(y => {
            y.open = y === target;
            y.issues.forEach(i => { i.open = i === issue; });
          });
          issue.sections = this.sectionsByIssue.get(target.year+'-'+issue.issue);
          selector = '#edition-'+target.year+'-'+issue.issue;
        }
      }
      this.setData({
        preview: false,
        years: years,
        totalArticles: meta.length,
        totalIssues: totalIssues,
        loading: false,
        stale: !!stale,
      }, () => {
        if (!selector || !this.edition || this.closed) return;
        this.centerEdition(selector, 0);
      });
  },

  onUnload() {
    tabbar.unmountCatalog(this);
    this.closed = true;
    clearTimeout(this.loadingTimer);
    this.catalogRequest++;
  },

  toggleYear(e) {
    this.edition = null;
    const year = e.currentTarget.dataset.year;
    const index = this.data.years.findIndex((row) => row.year === year);
    if (index >= 0) this.setData({ ['years[' + index + '].open']: !this.data.years[index].open });
  },

  centerEdition(selector, duration) {
    const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const top = this.data.headingTop + 44 + 60;
    const bottom = info.windowHeight - 64;
    const offset = Math.max(top, (top + bottom) / 2 - 24);
    wx.pageScrollTo({selector, offsetTop:-Math.round(offset), duration});
  },

  toggleIssue(e) {
    this.edition = null;
    const { year, issue } = e.currentTarget.dataset;
    const y = this.data.years.findIndex((row) => row.year === year);
    if (y < 0) return;
    const i = this.data.years[y].issues.findIndex((row) => row.issue === issue);
    if (i < 0) return;
    const open = !this.data.years[y].issues[i].open;
    if (open) require('../../utils/issue-state.js').visit(this.data.mag, year, issue);
    const path = 'years[' + y + '].issues[' + i + ']';
    this.setData({ [path + '.open']: open, [path + '.sections']: open ? this.sectionsByIssue.get(year + '-' + issue) : [] }, () => {
      if (!open) return;
      const selector = '#edition-' + year + '-' + issue;
      const window = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
      wx.createSelectorQuery().in(this).select(selector + ' .ir-header').boundingClientRect(rect => {
        if (rect && (rect.top < this.data.headingTop + 104 || rect.bottom + 52 > window.windowHeight - 72)) {
          this.centerEdition(selector, 180);
        }
      }).exec();
    });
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
