/** 三刊封面首次从网站下载，之后使用微信用户文件中的永久缓存。 */
const { DATA_HOST, MAGAZINE_ORDER } = require('./config.js');

const STORAGE_KEY = 'magazine_covers_v1';
const REVISIONS = 'magazine_cover_revisions';
const pending = {};
let generation = 0;
function revision(key) {
  const info = require('./issue-state.js').state()[key];
  return info && (info.cover || info.number) || '';
}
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
  generation++;
  wx.removeStorageSync(REVISIONS);
  const saved = wx.getStorageSync(STORAGE_KEY) || {};
  MAGAZINE_ORDER.forEach((key) => {
    if (!saved[key]) return;
    try { wx.getFileSystemManager().unlinkSync(saved[key]); } catch (e) { /* 缓存可能已被清理 */ }
  });
  wx.removeStorageSync(STORAGE_KEY);
}

function download(key, version, epoch) {
  return new Promise((resolve) => {
    wx.downloadFile({
      url: URLS[key] + (version ? '?v='+encodeURIComponent(version) : ''),
      success(res) {
        if (res.statusCode !== 200 || !res.tempFilePath) return resolve('');
        wx.saveFile({
          tempFilePath: res.tempFilePath,
          success(saved) {
            if (epoch !== generation || version !== revision(key)) {
              try { wx.getFileSystemManager().unlinkSync(saved.savedFilePath); } catch (_) {}
              return resolve('');
            }
            const paths = wx.getStorageSync(STORAGE_KEY) || {};
            const old = paths[key];
            paths[key] = saved.savedFilePath;
            wx.setStorageSync(STORAGE_KEY, paths);
            const versions = wx.getStorageSync(REVISIONS) || {};
            versions[key] = version;
            wx.setStorageSync(REVISIONS,versions);
            if (old && old !== paths[key]) {
              try { wx.getFileSystemManager().unlinkSync(old); } catch (_) {}
            }
            resolve(saved.savedFilePath);
          },
          fail() { resolve(res.tempFilePath); },
        });
      },
      fail() { resolve(''); },
    });
  });
}

async function ensure(onReady, keys = MAGAZINE_ORDER) {
  const cached = getCached();
  const versions = wx.getStorageSync(REVISIONS) || {};
  const epoch = generation;
  await Promise.all(keys.map(async (key) => {
    const version = revision(key);
    if (cached[key] && (!version || versions[key] === version)) return;
    const id = [epoch,key,version].join(':');
    if (!pending[id]) pending[id] = download(key,version,epoch).finally(() => { delete pending[id]; });
    const path = await pending[id];
    if (path && epoch === generation && version === revision(key) && typeof onReady === 'function') onReady(key, path);
  }));
}

module.exports = { getCached, ensure, invalidate, clear };
