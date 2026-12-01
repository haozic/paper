const net = require('../../utils/net.js');
const store = require('../../utils/store.js');
const { MAGAZINES, MAGAZINE_ORDER, DATA_HOST } = require('../../utils/config.js');
const tabbar = require('../../utils/tabbar.js');
const covers = require('../../utils/covers.js');

const CATALOG_SNAPSHOT = require('../../data/mini_catalog.js');

Page({
  data: {
    themeClass: '',
    mags: [],
    offline: false,
  },

  onShow() {
    tabbar.sync(this, 3, false);
    const settings = store.getReadingSettings();
    const app = getApp();
    const mags = MAGAZINE_ORDER.map((key) => {
      const snap = CATALOG_SNAPSHOT.mags.filter((m) => m.key === key)[0] || {};
      return {
        key: key,
        name: MAGAZINES[key].name,
        articles: snap.articles || 0,
        issues: snap.issues || 0,
      };
    });
    this.setData({
      themeClass: settings.theme === 'dark' ? 'theme-dark' : '',
      mags: mags,
      offline: !(app && app.globalData && app.globalData.online),
    });
    this.refreshCounts(mags);
  },

  async refreshCounts(mags) {
    try {
      const res = await net.getJSON('data/counts.json', { maxAgeMs: 10 * 60 * 1000 });
      const counts = res.data || {};
      this.setData({
        mags: mags.map((m) => ({
          key: m.key,
          name: m.name,
          articles: counts[m.key] ? counts[m.key].articles : m.articles,
          issues: counts[m.key] ? counts[m.key].issues : m.issues,
        })),
      });
    } catch (e) {
      // 用包内快照
    }
  },

  clearCache() {
    wx.showModal({
      title: '清除本地缓存',
      content: '会删除已缓存的目录、正文、检索索引与封面，下次进入需要重新下载。',
      confirmColor: '#9e2922',
      success: (res) => {
        if (!res.confirm) return;
        net.clearCache();
        covers.clear();
        wx.showToast({ title: '已清除', icon: 'none' });
      },
    });
  },

  openSource() {
    wx.setClipboardData({
      data: DATA_HOST,
      success() {
        wx.showToast({ title: '网址已复制，请到浏览器打开', icon: 'none' });
      },
    });
  },
});
