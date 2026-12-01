const store = require('./store.js');

function sync(page, selected, hidden) {
  if (!page || typeof page.getTabBar !== 'function') return;
  const tab = page.getTabBar();
  if (tab && tab.setData) tab.setData({ selected: selected, hidden: !!hidden, dark: store.getReadingSettings().theme === 'dark' });
}
module.exports = { sync };
