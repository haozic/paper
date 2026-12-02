/**
 * 自定义顶栏的几何量。
 *
 * 小程序用 navigationStyle: custom 自己画顶栏，所以要自己避开
 * 状态栏与微信右上角的胶囊按钮：
 *
 *   navTop    状态栏高度，顶栏内容从这条线以下开始
 *   navRight  动作组右缘到屏幕右缘的距离
 *             有胶囊时贴着胶囊左侧 8px，取不到胶囊时退回网页版的右边距
 */
function metrics(fallbackRight) {
  let system = {};
  let capsule = null;
  try { system = wx.getSystemInfoSync() || {}; } catch (e) { /* 使用默认值 */ }
  try { capsule = wx.getMenuButtonBoundingClientRect(); } catch (e) { /* 旧基础库 */ }
  const top = system.statusBarHeight || 24;
  const width = system.windowWidth || 375;
  let right = fallbackRight === undefined ? 20 : fallbackRight;
  if (capsule && capsule.left) {
    right = Math.max(0, width - capsule.left + 8);
  }
  const navBottom = capsule && capsule.bottom > top ? capsule.bottom : top + 44;
  return { navTop: top, navRight: right, navBottom };
}

module.exports = { metrics };
