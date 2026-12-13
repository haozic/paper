const { syncPage } = require('./theme.js');
const store = require('./store.js');

// switchTab 的页面不一定在 getCurrentPages() 里。保留已挂载的主页面以便切换前准备首帧。
let mainPage;
let catalogPage;
let catalogTrip = 0;
function mountCatalog(page) { catalogPage = page; }
function unmountCatalog(page) { if (catalogPage === page) catalogPage = null; }
function openCatalog(mag) {
  const trip = ++catalogTrip;
  const navigate = () => {
    if (trip === catalogTrip) wx.switchTab({url:'/pages/catalog/catalog'});
  };
  if (catalogPage) catalogPage.prepareCatalog(mag,navigate);
  else navigate();
}
let pending;
function mountMain(page) { mainPage = page; }
function unmountMain(page) { if (mainPage === page) mainPage = null; }
function openMain(index) {
  const trip = {index};
  pending = trip;
  function navigate() {
    if (pending !== trip) return;
    wx.switchTab({url:'/pages/index/index', fail() { if (pending === trip) pending = null; }});
  }
  if (mainPage) mainPage.prepareMain(index,navigate);
  else navigate();
}
function requestedMain() { return pending && pending.index; }
function finishMain() { pending = null; }

function sync(page, selected, hidden) {
  const dark = syncPage(page,store.getReadingSettings().theme);
  if (typeof page.getTabBar !== 'function') return;
  const tab = page.getTabBar();
  if (!tab || !tab.setData) return;
  tab.setData({ selected, hidden: !!hidden, dark, backupReminder:!!require('./notebook.js').status().remind });
}
module.exports = { sync, mountCatalog, unmountCatalog, openCatalog, mountMain, unmountMain, openMain, requestedMain, finishMain };
