/** 自定义顶栏避开状态栏与微信右上角胶囊。 */
function metrics() {
  let system = {};
  let capsule = null;
  try { system = wx.getSystemInfoSync() || {}; } catch (e) { /* 使用默认值 */ }
  try { capsule = wx.getMenuButtonBoundingClientRect(); } catch (e) { /* 旧基础库 */ }
  const top = system.statusBarHeight || 24;
  const width = system.windowWidth || 375;
  const right = capsule && capsule.left ? width - capsule.left + 8 : 105;
  return { navTop: top, navRight: right };
}

module.exports = { metrics };
