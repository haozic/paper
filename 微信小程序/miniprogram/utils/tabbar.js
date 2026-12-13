const { syncPage } = require('./theme.js');
const store = require('./store.js');

// 每个标签页有独立的底栏实例，进入目标页时从刚点过的标签位置起步。
let pending = null;
function switchMain(from, to, url) {
  const trip = {from, to};
  pending = trip;
  wx.switchTab({url, fail() { if (pending === trip) pending = null; }});
}

function sync(page, selected, hidden) {
  const dark = syncPage(page,store.getReadingSettings().theme);
  if (typeof page.getTabBar !== 'function') return;
  const tab = page.getTabBar();
  if (!tab || !tab.setData) return;
  const trip = pending;
  pending = null;
  const slide = trip && trip.to === selected && trip.from >= 0 && trip.from !== selected;
  tab.setData({ selected, slide:!!slide, slideFrom:slide ? trip.from : selected, hidden: !!hidden, dark, backupReminder:!!require('./notebook.js').status().remind });
}
module.exports = { sync, switchMain };
