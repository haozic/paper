/**
 * 小程序入口。
 *
 * 全局只做三件事：
 *   1. 读一次本地阅读设置（字号、主题、纸张等），供各页面取用；
 *   2. 跟随系统网络状态，界面据此提示离线；
 *   3. 校验线上的跨刊标题索引是否已更新（网站每天自动更新内容，索引也会变）。
 */

const store = require('./utils/store.js');
const search = require('./utils/search.js');
const { MAGAZINE_ORDER } = require('./utils/config.js');

App({
  globalData: {
    /** 当前刊物 */
    mag: MAGAZINE_ORDER[0],
    /** 阅读设置 */
    settings: null,
    /** 是否在线 */
    online: true,
    /** 索引是否有新版本 */
    indexUpdated: false,
  },

  onLaunch() {
    const settings = store.getReadingSettings();
    this.globalData.settings = settings;
    this.applyTheme(settings.theme);

    wx.onNetworkStatusChange((res) => {
      this.globalData.online = !!res.isConnected;
      const pages = getCurrentPages();
      pages.forEach((p) => {
        if (p && typeof p.onNetworkChange === 'function') p.onNetworkChange(this.globalData.online);
      });
    });

    // 静默校验索引：线上有更新就在下次进入检索页时自动重新拉取
    search.checkIndexUpdate().then((changed) => {
      this.globalData.indexUpdated = !!changed;
    }).catch(() => {});
  },

  /**
   * 应用主题：把窗口背景与导航栏颜色一起切过去。
   * @param {string} theme auto / light / dark
   */
  applyTheme(theme) {
    const t = theme || 'auto';
    let dark = t === 'dark';
    if (t === 'auto') {
      try {
        dark = wx.getSystemInfoSync().theme === 'dark';
      } catch (e) {
        dark = false;
      }
    }
    wx.setBackgroundColor({
      backgroundColor: dark ? '#201f1d' : '#f6f3ed',
      backgroundColorTop: dark ? '#201f1d' : '#f6f3ed',
      backgroundColorBottom: dark ? '#201f1d' : '#f6f3ed',
      backgroundColorDark: '#201f1d',
    });
    wx.setNavigationBarColor({
      frontColor: '#ffffff',
      backgroundColor: dark ? '#201f1d' : '#96382f',
    });
    this.globalData.dark = dark;
  },

  /**
   * 切换主题并落盘。
   * @param {string} theme auto / light / dark
   */
  setTheme(theme) {
    this.globalData.settings = store.getReadingSettings();
    this.globalData.settings.theme = theme;
    store.saveReadingSettings({ theme: theme });
    this.applyTheme(theme);
  },
});
