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

module.exports = { syncSystem, isDark };
