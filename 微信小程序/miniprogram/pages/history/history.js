const history = require("../../utils/history.js");
Page({
  data: { days: [], rows: [], selected: "", minutes: 0, count: 0, visits: 0 },
  onShow() {
    const theme = require("../../utils/theme.js");
    const settings = require("../../utils/store.js").getReadingSettings();
    const dark = theme.isDark(settings.theme);
    this.setData({ themeClass: dark ? "theme-dark" : "" });
    wx.setNavigationBarColor({
      frontColor: dark ? "#ffffff" : "#000000",
      backgroundColor: dark ? "#191c22" : "#f3f4f7",
    });
    this.refresh(this.data.selected || history.day(Date.now()));
  },
  refresh(selected) {
    const all = history.read(),
      days = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const first = new Date(today);
    first.setDate(first.getDate() - 181);
    first.setDate(first.getDate() - first.getDay());
    for (let d = new Date(first); d <= today; d.setDate(d.getDate() + 1)) {
      const date = history.day(d.getTime()),
        ms = Object.values(all[date] || {}).reduce((n, r) => n + r.ms, 0);
      days.push({
        date,
        level:
          ms === 0
            ? 0
            : ms < 300000
              ? 1
              : ms < 900000
                ? 2
                : ms < 1800000
                  ? 3
                  : 4,
      });
    }
    const rows = Object.values(all[selected] || {})
      .sort((a, b) => b.last - a.last)
      .map((r) => ({
        ...r,
        time: new Date(r.last).toTimeString().slice(0, 5),
        duration: r.ms < 60000 ? Math.floor(r.ms / 1000) + " 秒" : Math.round(r.ms / 60000) + " 分钟",
      }));
    this.setData({
      days,
      today:history.day(today),
      earliest:history.day(new Date(today.getFullYear(), today.getMonth() - 11, 1)),
      selected,
      rows,
      count: rows.length,
      visits: rows.reduce((n, r) => n + r.count, 0),
      minutes: Math.round(rows.reduce((n, r) => n + r.ms, 0) / 60000),
    });
  },
  selectDay(e) {
    this.refresh(e.currentTarget.dataset.date || e.detail.value);
  },
  openArticle(e) {
    const r = this.data.rows[e.currentTarget.dataset.index];
    wx.navigateTo({
      url:
        "/pages/article/article?mag=" +
        r.mag +
        "&url=" +
        encodeURIComponent(r.url) +
        "&resume=1",
    });
  },
});
