const { isDark } = require('../../utils/theme.js');
const net = require('../../utils/net.js');
const store = require('../../utils/store.js');
const { MAGAZINES, MAGAZINE_ORDER } = require('../../utils/config.js');
const tabbar = require('../../utils/tabbar.js');

const nav = require('../../utils/nav.js');
const snapshot = require('../../data/mini_summary.js');

function issueLabel(pair) {
  return pair[0] + ' 年第 ' + pair[1] + ' 期';
}

function archiveView(summary, dateLabel = '内置数据截至') {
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
  return { dateLabel, updated: summary.updated, mags };
}

Page({
  data: Object.assign({ themeClass: '', headingTop: 24, headingRight: 108 }, archiveView(snapshot)),

  toggleLicenses() {
    this.setData({licenses:this.data.licenses ? null : require('../../data/font-licenses.js')});
  },

  onResize() {
    this.setData(nav.metrics());
  },

  onLoad() {
    this.setData(nav.metrics());
  },

  async onShow() {
    tabbar.sync(this, -1, true);
    const settings = store.getReadingSettings();
    this.setData({ themeClass: isDark(settings.theme) ? 'theme-dark' : '' });
    try {
      const res = await net.getJSON('data/archive-summary.json', { maxAgeMs: 600000 });
      this.setData(archiveView(res.data, res.stale ? '缓存数据截至' : '最近采集'));
    } catch (e) {
      this.setData(archiveView(snapshot));
    }
  },
});
