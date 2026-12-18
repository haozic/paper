const { isDark } = require('../../utils/theme.js');
const store = require('../../utils/store.js');
const net = require('../../utils/net.js');
const { MAGAZINES, SHELF_ORDER } = require('../../utils/config.js');
const nav = require('../../utils/nav.js');
const tabbar = require('../../utils/tabbar.js');
const covers = require('../../utils/covers.js');
const reminders = require('../../utils/reminders.js');

/** 包内的目录骨架，作为离线兜底。 */
const CATALOG_SNAPSHOT = require('../../data/mini_catalog.js');

Page({
  onShareAppMessage() {
    const mag = this.data.catalogMag;
    if (this.data.mainTab === 3 && MAGAZINES[mag]) return {
      title:MAGAZINES[mag].fullName+' · 知更助手',path:'/pages/catalog/catalog?mag='+mag,imageUrl:mag === 'studytimes' ? this.paperCover() : '/assets/share/'+mag+'.jpg',
    };
    return require('../../utils/share.js').homeCard();
  },

  data: {
    themeClass:require('../../utils/theme.js').initialClass(),
    headingTop: 24, headingRight: 108,
    mainTab:0, visitedFavorites:false, visitedSettings:false,
    magazines: [],
    resume: null,
    online: true,
  },

  onResize() {
    this.setData(nav.metrics());
  },

  onLoad() {
    tabbar.mountMain(this);
    const target = tabbar.requestedMain();
    if (target != null) this.prepareMain(target);
    this.covers = covers.getCached();
    const settings = store.getReadingSettings();
    this.setData(Object.assign({ themeClass: isDark(settings.theme) ? 'theme-dark' : '' }, nav.metrics()));
    this.loadData();
  },

  async refreshShelf() {
    if (this.data.refreshing) return;
    this.setData({refreshing:true});
    try { await Promise.all([this.refreshIssues(), this.loadPaper(true)]); } finally { this.setData({refreshing:false}); }
  },

  async refreshIssues() {
    const issues = require('../../utils/issue-state.js');
    const saved = issues.state();
    this.setData({ badges: reminders.badges(saved) });
    try {
      const result = await net.getJSON('data/reader/versions.json', { maxAgeMs: 60000 });
      if (!result.stale) {
        issues.update(result.data);
        this.setData({ badges: reminders.badges(issues.state()) });
        this.loadCovers();
      }
    } catch (err) { /* 离线时使用上次状态 */ }
  },

  onShow() {
    getApp().globalData.coversCleared = false;
    tabbar.finishMain();
    tabbar.sync(this,this.data.mainTab === 3 ? -1 : this.data.mainTab,false);
    const panel = this.selectComponent && this.selectComponent(this.data.mainTab === 1 ? '#favorites-panel' : '#settings-panel');
    if ((this.data.mainTab === 1 || this.data.mainTab === 2) && panel) panel.onShow();
    this.refreshIssues();
    this.loadResume();
    this.loadCovers();
    const app = getApp();
    if (app && app.globalData && app.globalData.indexUpdated) {
      app.globalData.indexUpdated = false;
      this.loadData();
    }
  },

  onUnload() { tabbar.unmountMain(this); },

  // 在旧页面仍可见时提交目标标签及颜色，等待视图更新再切换微信窗口。
  prepareMain(index, ready) {
    const dark = isDark(store.getReadingSettings().theme);
    const patch = {mainTab:index, themeClass:dark ? 'theme-dark' : ''};
    if (index === 1) patch.visitedFavorites = true;
    if (index === 2) patch.visitedSettings = true;
    const bar = this.getTabBar && this.getTabBar();
    this.setData(patch, () => {
      if (bar) bar.setData({selected:index === 3 ? -1 : index, dark, hidden:false},ready);
      else if (ready) ready();
    });
  },

  selectMain(index) {
    if (![0,1,2].includes(index) || index === this.data.mainTab) return;
    const patch = {mainTab:index};
    if (index === 1) patch.visitedFavorites = true;
    if (index === 2) patch.visitedSettings = true;
    this.setData(patch);
    const bar = this.getTabBar && this.getTabBar();
    if (bar) bar.setData({selected:index});
  },
  lockNotes(e) { this.setData({notesLocked:!!e.detail}); },
  moreNotes() {
    const panel = this.selectComponent('#favorites-panel');
    if (panel) panel.onReachBottom();
  },
  onNetworkChange(online) {
    this.setData({ online: online });
    if (online) this.loadCovers();
  },

  goHistory() { wx.navigateTo({url:'/pages/history/history'}); },

  paperCover() {
    return require('../../utils/config.js').DATA_HOST + '/data/studytimes/cover.jpg?v=' + (this.latestPaperDate || 'latest');
  },
  async loadPaper(forceRefresh) {
    try {
      const {data} = await require('../../utils/studytimes.js').catalog(forceRefresh);
      const latestMonth = Object.keys(data.months).sort().pop();
      this.latestPaperDate = data.months[latestMonth][0].date;
      this.setData({magazines:this.data.magazines.map(item => item.key === 'studytimes'
        ? {...item, cover:this.paperCover(), articles:data.articles, issues:data.issues} : item)});
    } catch (err) { /* 没有网络时保留书架入口 */ }
  },

  loadCovers() {
    this.covers = covers.getCached();
    this.setData({ magazines:this.data.magazines.map(m => ({...m,cover:m.key === 'studytimes' ? this.paperCover() : this.covers[m.key] || ''})) });
    return covers.ensure((key, path) => {
      this.covers[key] = path;
      this.setData({ magazines: this.data.magazines.map((m) =>
        m.key === key ? Object.assign({}, m, { cover: path }) : m) });
    }).catch(() => {});
  },

  /**
   * 载入三刊计数；网络不可用时使用包内目录快照。
   */
  async loadData() {
    const magazines = SHELF_ORDER.map((key) => {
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
    this.loadPaper(false);

    // 计数（很小，失败不影响页面）
    try {
      const res = await net.getJSON('data/counts.json', { maxAgeMs: 10 * 60 * 1000 });
      const counts = res.data || {};
      const merged = this.data.magazines.map((m) => ({
        key: m.key,
        name: m.name,
        desc: m.desc,
        cover: m.key === 'studytimes' ? m.cover : this.covers[m.key] || '',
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
    if (key === 'studytimes') {
      this.setData({magazines:this.data.magazines.map(m => m.key === key ? {...m, cover:''} : m)});
      return;
    }
    if (this.covers[key] !== e.currentTarget.dataset.path) return;
    covers.invalidate(key);
    delete this.covers[key];
    const list = this.data.magazines.map((m) => (m.key === key ? Object.assign({}, m, { cover: '' }) : m));
    this.setData({ magazines: list });
  },

  openMagazine(e) {
    const mag = e.currentTarget.dataset.mag;
    if (!MAGAZINES[mag]) return;
    getApp().globalData.mag = mag;
    this.setData({catalogMag:mag,mainTab:3});
    const bar = this.getTabBar && this.getTabBar();
    if (bar) bar.setData({selected:-1});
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
    this.selectMain(1);
  },

  goSettings() {
    this.selectMain(2);
  },
});
