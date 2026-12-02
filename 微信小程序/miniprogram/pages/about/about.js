const net = require('../../utils/net.js');
const store = require('../../utils/store.js');
const { MAGAZINES, MAGAZINE_ORDER } = require('../../utils/config.js');
const tabbar = require('../../utils/tabbar.js');
const covers = require('../../utils/covers.js');

const snapshot = require('../../data/mini_summary.js');

function issueLabel(pair) {
  return pair[0] + ' 年第 ' + pair[1] + ' 期';
}

function archiveView(summary) {
  const mags = MAGAZINE_ORDER.map((key) => {
    const row = summary.magazines[key];
    const mag = MAGAZINES[key];
    return {
      key, name: mag.fullName, source: mag.source,
      publisher: key === 'djyj' ? '共产党员网' : '求是网',
      range: issueLabel(row.first) + ' 至 ' + issueLabel(row.latest),
      articles: row.articles, issues: row.issues,
    };
  });
  return { updated: summary.updated, mags };
}

Page({
  data: Object.assign({ themeClass: '' }, archiveView(snapshot)),

  async onShow() {
    tabbar.sync(this, -1, true);
    const settings = store.getReadingSettings();
    this.setData({ themeClass: settings.theme === 'dark' ? 'theme-dark' : '' });
    try {
      const res = await net.getJSON('data/archive-summary.json', { maxAgeMs: 600000 });
      this.setData(archiveView(res.data));
    } catch (e) {
      // 首次离线进入时沿用包内采集快照。
    }
  },

  clearCache() {
    wx.showModal({
      title: '清除本地缓存',
      content: '会删除已缓存的目录、正文、检索索引与封面，下次进入需要重新下载。',
      confirmText: '清除',
      confirmColor: '#9e2922',
      success: (res) => {
        if (!res.confirm) return;
        net.clearCache();
        covers.clear();
        wx.showToast({ title: '已清除', icon: 'none' });
      },
    });
  },
});
