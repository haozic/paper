/** 三刊封面首次从网站下载，之后使用微信用户文件中的永久缓存。 */
const { DATA_HOST, MAGAZINE_ORDER } = require('./config.js');

const STORAGE_KEY = 'magazine_covers_v1';
const URLS = {
  qs: DATA_HOST + '/assets/img/cover_qs.jpg',
  hqwg: DATA_HOST + '/assets/img/cover_hqwg.jpg',
  djyj: DATA_HOST + '/assets/img/cover_djyj.jpg',
};

function getCached() {
  const saved = wx.getStorageSync(STORAGE_KEY) || {};
  const fs = wx.getFileSystemManager();
  const result = {};
  MAGAZINE_ORDER.forEach((key) => {
    const path = saved[key];
    if (!path) return;
    try {
      fs.accessSync(path);
      result[key] = path;
    } catch (e) { /* 文件可能已被微信清理，稍后重新下载 */ }
  });
  return result;
}

function invalidate(key) {
  const saved = wx.getStorageSync(STORAGE_KEY) || {};
  if (!saved[key]) return;
  delete saved[key];
  wx.setStorageSync(STORAGE_KEY, saved);
}

function clear() {
  const saved = wx.getStorageSync(STORAGE_KEY) || {};
  MAGAZINE_ORDER.forEach((key) => {
    if (!saved[key]) return;
    try { wx.getFileSystemManager().unlinkSync(saved[key]); } catch (e) { /* 缓存可能已被清理 */ }
  });
  wx.removeStorageSync(STORAGE_KEY);
}

function download(key) {
  return new Promise((resolve) => {
    wx.downloadFile({
      url: URLS[key],
      success(res) {
        if (res.statusCode !== 200 || !res.tempFilePath) return resolve('');
        wx.saveFile({
          tempFilePath: res.tempFilePath,
          success(saved) {
            const paths = wx.getStorageSync(STORAGE_KEY) || {};
            paths[key] = saved.savedFilePath;
            wx.setStorageSync(STORAGE_KEY, paths);
            resolve(saved.savedFilePath);
          },
          fail() { resolve(res.tempFilePath); },
        });
      },
      fail() { resolve(''); },
    });
  });
}

async function ensure(onReady) {
  const cached = getCached();
  await Promise.all(MAGAZINE_ORDER.filter((key) => !cached[key]).map(async (key) => {
    const path = await download(key);
    if (path && typeof onReady === 'function') onReady(key, path);
  }));
}

module.exports = { getCached, ensure, invalidate, clear };
