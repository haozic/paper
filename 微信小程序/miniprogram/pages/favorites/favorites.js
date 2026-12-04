const { isDark } = require('../../utils/theme.js');
const store = require('../../utils/store.js');
const { MAGAZINES } = require('../../utils/config.js');
const tabbar = require('../../utils/tabbar.js');

const nav = require('../../utils/nav.js');

const swipe = require('../../utils/swipe.js');

Page(Object.assign({}, swipe, {
  data: {
    themeClass: '',
    favorites: [],
    managing: false,
    headingTop: 24,
    headingRight: 108,
  },

  onResize() {
    this.setData(nav.metrics());
  },

  onShow() {
    this.setData({ swipeKey: '', dragKey: '' });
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
    this.setData(Object.assign(nav.metrics(), { themeClass: isDark(settings.theme) ? 'theme-dark' : '', favorites: list, managing: false }));
  },

  openFolders() {
    wx.navigateTo({ url: '/pages/folders/folders' });
  },

  toggleManage() {
    this.setData({ managing: !this.data.managing, swipeKey: '', dragKey: '' });
  },

  removeFavorite(e) {
    const url = e.currentTarget.dataset.url;
    if (!this.data.managing && this.data.swipeKey !== url) return;
    if (!store.saveFavorites(store.getFavorites().filter((item) => item.url !== url))) {
      return wx.showToast({ title: '未能移除，请重试', icon: 'none' });
    }
    const favorites = this.data.favorites.filter((item) => item.url !== url);
    this.setData({ favorites, swipeKey: '', managing: this.data.managing && favorites.length > 0 });
  },

  openArticle(e) {
    if (this.closeBeforeTap()) return;
    if (this.data.managing) return;
    const { url, mag } = e.currentTarget.dataset;
    wx.navigateTo({ url: '/pages/article/article?mag=' + mag + '&url=' + encodeURIComponent(url) });
  },

  exportFavorites() {
    const lines = this.data.favorites.map((f) => {
      const issue = f.y ? f.y + '年第' + f.i + '期' : '';
      return f.t + '\n' + [f.magName, issue].filter(Boolean).join(' · ') + '\n' + f.url;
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
        if (!store.saveFavorites([])) return wx.showToast({ title: '未能清空，请重试', icon: 'none' });
        this.setData({ favorites: [], managing: false });
        wx.showToast({ title: '已清空', icon: 'none' });
      },
    });
  },
}));
