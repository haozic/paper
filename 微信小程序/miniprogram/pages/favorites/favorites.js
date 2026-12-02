const store = require('../../utils/store.js');
const { MAGAZINES } = require('../../utils/config.js');
const tabbar = require('../../utils/tabbar.js');

const nav = require('../../utils/nav.js');

Page({
  data: {
    themeClass: '',
    favorites: [],
    headingTop: 24,
    headingRight: 108,
  },

  onResize() {
    this.setData(nav.metrics());
  },

  onShow() {
    tabbar.sync(this, 2, false);
    const settings = store.getReadingSettings();
    const list = store.getFavorites().map((f) => ({
      url: f.url,
      t: f.t || '（无标题）',
      a: f.a || '',
      y: f.y || 0,
      i: f.i || 0,
      mag: f.mag || 'qs',
      magName: MAGAZINES[f.mag] ? MAGAZINES[f.mag].name : (f.mag || ''),
    }));
    this.setData(Object.assign(nav.metrics(), { themeClass: settings.theme === 'dark' ? 'theme-dark' : '', favorites: list }));
  },

  openArticle(e) {
    const { url, mag } = e.currentTarget.dataset;
    wx.navigateTo({ url: '/pages/article/article?mag=' + mag + '&url=' + encodeURIComponent(url) });
  },

  exportFavorites() {
    const lines = this.data.favorites.map((f) => {
      const issue = f.y ? f.y + '年第' + f.i + '期' : '';
      return f.magName + ' · ' + issue + ' · ' + f.t + '\n' + f.url;
    });
    wx.setClipboardData({
      data: lines.join('\n\n'),
      success() {
        wx.showToast({ title: '已复制到剪贴板', icon: 'none' });
      },
    });
  },

  clearFavorites() {
    wx.showModal({
      title: '清空收藏',
      content: '确定要删除全部收藏吗？',
      confirmColor: '#9e2922',
      success: (res) => {
        if (!res.confirm) return;
        store.saveFavorites([]);
        this.setData({ favorites: [] });
        wx.showToast({ title: '已清空', icon: 'none' });
      },
    });
  },
});
