const net = require('../../utils/net.js');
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
  onShareAppMessage: require('../../utils/share.js').homeCard,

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
    try {
      const res = await net.getJSON('data/archive-summary.json', { maxAgeMs: 600000 });
      this.setData(archiveView(res.data, res.stale ? '缓存数据截至' : '最近采集'));
    } catch (e) {
      this.setData(archiveView(snapshot));
    }
    const result = await require('../../utils/studytimes.js').catalog().catch(() => null);
    const paper = MAGAZINES.studytimes;
    const info = {key:paper.key, name:paper.fullName, publisher:'学习时报数字报', source:paper.source};
    if (result) {
      const {months, articles, issues} = result.data;
      const keys = Object.keys(months).sort();
      const first = months[keys[0]];
      info.range = first[first.length - 1].date + ' 至 ' + months[keys[keys.length - 1]][0].date;
      Object.assign(info, {articles, issues});
    }
    this.setData({mags:this.data.mags.filter(item => item.key !== paper.key).concat(info)});
  },
});
