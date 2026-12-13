let systemTheme = 'light';

function syncSystem(value) {
  if (!value) {
    try {
      const info = wx.getAppBaseInfo ? wx.getAppBaseInfo() : wx.getSystemInfoSync();
      value = info.theme;
    } catch (e) { /* 沿用最近一次系统通知 */ }
  }
  if (value === 'dark' || value === 'light') systemTheme = value;
}

function isDark(preference) {
  return preference === 'dark' || (preference === 'auto' && systemTheme === 'dark');
}

function initialClass() {
  return isDark(require('./store.js').getReadingSettings().theme) ? 'theme-dark' : '';
}

function syncWindow(dark, paper) {
  const color = dark ? '#191c22' : paper || '#f3f4f7';
  wx.setBackgroundColor({backgroundColor:color, backgroundColorTop:color, backgroundColorBottom:color});
  wx.setNavigationBarColor({frontColor:dark ? '#ffffff' : '#000000', backgroundColor:color, animation:{duration:0,timingFunc:'linear'}});
}

// 缓存的 tab 不一定在当前页面栈里，每次显示都重新应用偏好。
function syncPage(page, preference) {
  const dark = isDark(preference);
  const themeClass = dark ? 'theme-dark' : '';
  if (page.data.themeClass !== themeClass) page.setData({themeClass});
  syncWindow(dark);
  return dark;
}

module.exports = { syncSystem, isDark, initialClass, syncWindow, syncPage };
