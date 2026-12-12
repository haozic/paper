const { syncPage } = require('./theme.js');
const store = require('./store.js');

function sync(page, selected, hidden) {
  const dark = syncPage(page,store.getReadingSettings().theme);
  if (typeof page.getTabBar !== 'function') return;
  const tab = page.getTabBar();
  if (tab && tab.setData) tab.setData({ selected: selected, hidden: !!hidden, dark, backupReminder:!!require('./notebook.js').status().remind });
}
module.exports = { sync };
