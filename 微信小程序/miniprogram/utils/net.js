/**
 * 网络与缓存层。
 *
 * 所有数据都从网站同源的 JSON 文件取（https://paper.zhouhao.cn/data/...），
 * 小程序不做任何后端改动。缓存策略：
 *
 *   1. 首次取数走网络，结果落到用户文件系统（wx.env.USER_DATA_PATH）；
 *   2. 再次取数先看本地副本，命中就立刻返回，不等网络；
 *   3. 带 ETag 的请求走 If-None-Match，服务端回 304 时不传正文，
 *      流量几乎为零，同时能知道线上内容是否已更新；
 *   4. 断网时回落本地副本，并标记 stale，让界面提示「当前数据为离线缓存」。
 */

const { DATA_HOST } = require('./config.js');
const store = require('./store.js');

const fs = wx.getFileSystemManager();
const CACHE_DIR = wx.env.USER_DATA_PATH + '/cache';

/**
 * 确保缓存目录存在。
 */
function ensureDir() {
  try {
    fs.mkdirSync(CACHE_DIR);
  } catch (e) {
    // 已存在或不支持，忽略
  }
}

/**
 * 把数据路径转成可用的缓存文件名。
 * @param {string} path 数据路径，如 data/qs/meta.json
 * @returns {string}
 */
function cacheKey(path) {
  return String(path).replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * 缓存文件的完整路径。
 * @param {string} key 缓存键
 * @returns {string}
 */
function cacheFile(key) {
  return CACHE_DIR + '/' + key + '.json';
}

/**
 * 读缓存文本。
 * @param {string} key 缓存键
 * @returns {string|null}
 */
function readCache(key) {
  try {
    const p = cacheFile(key);
    fs.accessSync(p);
    return fs.readFileSync(p, 'utf8');
  } catch (e) {
    return null;
  }
}

/**
 * 写缓存文本。
 * @param {string} key 缓存键
 * @param {string} text 内容
 */
function evictionCandidates(exclude) {
  const reads = new Map();
  for (const [url, pos] of Object.entries(store.getPositions())) {
    const id = require('./article-id.js').articleId(url);
    reads.set(cacheKey('data/reader/' + pos.mag + '/' + id + '.json') + '.json', pos.ts);
  }
  return fs.readdirSync(CACHE_DIR)
    .filter(name => /^data_reader_(qs|hqwg|djyj)_[0-9a-f]{8}\.json\.json$/.test(name) && name !== exclude)
    .map(name => ({name, lastRead:reads.get(name) || 0}))
    .sort((a,b) => a.lastRead - b.lastRead);
}

function writeCache(key, text) {
  const file = cacheFile(key);
  const temp = file + '.tmp';
  let candidates;
  try {
    ensureDir();
    while (true) {
      try {
        fs.writeFileSync(temp, text, 'utf8');
        fs.renameSync(temp, file);
        return true;
      } catch (err) {
        if (!/quota|space|storage limit|size limit|ENOSPC|exceed.*limit/i.test(String(err.errMsg || err.message))) throw err;
        if (!candidates) candidates = evictionCandidates(key + '.json');
        const oldest = candidates.shift();
        if (!oldest) throw err;
        fs.unlinkSync(CACHE_DIR + '/' + oldest.name);
      }
    }
  } catch (err) { return false; }
  finally { try { fs.unlinkSync(temp); } catch (ignored) {} }
}

function record(path) {
  const key = cacheKey(path);
  try {
    const value = JSON.parse(readCache(key));
    if (!value) return null;
    if (value.cacheFormat === 1) return value;
    // Older installations stored the raw payload. Revalidate without a legacy ETag.
    return {data:value, checkedAt:Date.now() - cacheAge(key), etag:''};
  } catch (err) { return null; }
}
function offline() {
  const app = getApp();
  return !!(app && app.globalData && app.globalData.online === false);
}
/**
 * 缓存文件的修改时间（毫秒）。
 * @param {string} key 缓存键
 * @returns {number} 0 表示没有缓存
 */
function cacheAge(key) {
  try {
    const st = fs.statSync(cacheFile(key));
    const modified = st.mtimeMs || st.lastModifiedTime;
    if (!modified) return Infinity;
    return Date.now() - (modified < 1e12 ? modified * 1000 : modified);
  } catch (e) {
    return 0;
  }
}

/**
 * 清空全部缓存。
 */
function clearCache() {
  recent.clear();
  try {
    const files = fs.readdirSync(CACHE_DIR);
    files.forEach((f) => {
      try {
        fs.unlinkSync(CACHE_DIR + '/' + f);
      } catch (e) {
        // 单个文件删不掉就算了
      }
    });
  } catch (e) {
    // 目录还不存在
  }
}

/**
 * 发一个请求。
 * @param {string} path 数据路径
 * @param {object} opts {method, etag, timeout}
 * @returns {Promise<object>} {statusCode, text, etag, notModified}
 */
function request(path, opts) {
  const o = opts || {};
  return new Promise((resolve, reject) => {
    const header = {};
    if (o.etag) header['If-None-Match'] = o.etag;
    wx.request({
      url: DATA_HOST + '/' + String(path).replace(/^\/+/, ''),
      method: o.method || 'GET',
      header: header,
      timeout: o.timeout || 25000,
      dataType: 'text',
      success(res) {
        const h = res.header || {};
        const etag = h.ETag || h.etag || '';
        if (res.statusCode === 304) {
          resolve({ statusCode: 304, text: '', etag: etag, notModified: true });
          return;
        }
        if (res.statusCode !== 200) {
          reject(Object.assign(new Error('HTTP ' + res.statusCode), {status:res.statusCode}));
          return;
        }
        resolve({ statusCode: 200, text: res.data || '', etag: etag, notModified: false });
      },
      fail(err) {
        reject(Object.assign(new Error((err && err.errMsg) || '网络请求失败'), {network:true}));
      },
    });
  });
}

// 只驻留最近打开的目录与期次，连续阅读时复用已经解析的对象。
const recent = new Map();
function remember(path, data, checkedAt) {
  if (!/\/(?:meta|issues\/\d+-\d+|reader\/\w+\/[0-9a-f]{8})\.json$/.test(path)) return;
  recent.delete(path);
  recent.set(path, { data, checkedAt });
  if (recent.size > 4) recent.delete(recent.keys().next().value);
}

/**
 * 取一个 JSON 数据文件，带缓存与 ETag 校验。
 *
 * @param {string} path 数据路径，如 data/qs/meta.json
 * @param {object} opts {maxAgeMs, forceRefresh, timeout}
 *   maxAgeMs：本地副本比这个新就直接用本地，不发请求。默认 0（每次都校验）。
 * @returns {Promise<object>} {data, fromCache, stale, etag}
 */
const pendingCatalogs = new Map();
function getJSON(path, opts) {
  if (path !== 'data/reader/versions.json' && (!path.endsWith('/meta.json') || (opts && opts.forceRefresh))) return loadJSON(path, opts);
  if (!pendingCatalogs.has(path)) {
    pendingCatalogs.set(path, loadJSON(path, opts).finally(() => pendingCatalogs.delete(path)));
  }
  return pendingCatalogs.get(path);
}

async function loadJSON(path, opts) {
  const o = opts || {};
  const key = cacheKey(path);
  const previous = recent.get(path);
  const revision = require('./issue-state.js').revision(path);
  const changedAt = revision && revision.changedAt || 0;
  if (previous && (!o.validate || o.validate(previous.data)) && previous.checkedAt >= changedAt && !o.forceRefresh && Date.now() - previous.checkedAt < o.maxAgeMs) {
    return { data: previous.data, fromCache: true, stale: false };
  }
  const saved = record(path);
  const cached = saved && (!o.validate || o.validate(saved.data)) && saved.data;
  if (cached && saved.checkedAt >= changedAt && !o.forceRefresh && Date.now() - saved.checkedAt < o.maxAgeMs) {
    remember(path, cached, saved.checkedAt);
    return {data:cached, fromCache:true, stale:false};
  }
  if (offline()) {
    if (cached) return {data:cached, fromCache:true, stale:true};
    throw Object.assign(new Error('当前离线，本机尚未保存这篇内容'), {network:true});
  }
  const etag = cached && saved.etag;
  let res;
  try {
    const version = path === 'data/reader/versions.json' ? Math.floor(Date.now() / 60000) : revision && revision.version;
    res = await request(version ? path + '?v=' + version : path, { etag: etag, timeout: o.timeout });
  } catch (err) {
    if (cached) {
      return { data: cached, fromCache: true, stale: true, etag: etag, error: err };
    }
    throw err;
  }

  // 304：服务端说没变，用本地副本
  if (res.notModified && cached) {
    writeCache(key, JSON.stringify({cacheFormat:1,data:cached,etag:res.etag || etag,checkedAt:Date.now()}));
    remember(path, cached, Date.now());
    return { data: cached, fromCache: true, stale: false, etag: res.etag || etag };
  }

  const text = res.text;
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    if (cached) {
      return { data: cached, fromCache: true, stale: true, etag: etag, error: err };
    }
    throw new Error('数据格式异常');
  }
  if (o.validate && !o.validate(data)) throw new Error("文章数据异常");
  const persisted = writeCache(key, JSON.stringify({cacheFormat:1,data,etag:res.etag,checkedAt:Date.now()}));
  if (persisted) remember(path, data, Date.now());
  else recent.delete(path);
  return { data: data, fromCache: false, stale: false, etag: res.etag };
}

/**
 * 判断线上数据是否比本地副本新（只发 HEAD，不传正文）。
 * @param {string} path 数据路径
 * @returns {Promise<boolean>} true 表示线上已更新
 */
async function isRemoteNewer(path) {
  const key = cacheKey(path);
  if (!cacheAge(key)) return false;
  const saved = record(path);
  const etag = saved && saved.etag || '';
  try {
    const res = await request(path, { method: 'HEAD', etag: etag, timeout: 12000 });
    if (res.notModified) return false;
    if (res.etag && etag && res.etag !== etag) return true;
    return !!(res.etag && !etag);
  } catch (e) {
    return false;
  }
}

const openingArticles = new Map();
function readArticle(mag, url) {
  const id = require('./article-id.js').articleId(url);
  const path = 'data/reader/' + mag + '/' + id + '.json';
  if (openingArticles.has(path)) return openingArticles.get(path);
  const pending = packageOrRemoteArticle(mag, url, path)
    .finally(() => openingArticles.delete(path));
  openingArticles.set(path, pending);
  return pending;
}

const refreshingArticles = new Map();
async function packageOrRemoteArticle(mag, url, path) {
  const options = {maxAgeMs:7 * 86400000, timeout:10000,
    validate:data => !!(data && data.article && data.article.u === url && typeof data.body === 'string')};
  const saved = record(path);
  const revision = require('./issue-state.js').revision(path);
  const stale = !saved || Date.now() - saved.checkedAt >= options.maxAgeMs || saved.checkedAt < (revision && revision.changedAt || 0);
  const refresh = () => {
    if (!refreshingArticles.has(path)) {
      const request = getJSON(path, options).finally(() => refreshingArticles.delete(path));
      refreshingArticles.set(path, request);
    }
    return refreshingArticles.get(path);
  };
  if (saved && options.validate(saved.data)) {
    if (stale && !offline()) refresh().catch(() => {});
    return {data:saved.data, fromCache:true, stale:offline()};
  }
  const latest = require('../data/mini_catalog.js').mags.find(item => item.key === mag);
  const article = latest && latest.latestArticles.find(item => item.u === url);
  const packs = require('./packs.js');
  const pack = article && await packs.load(mag);
  const bundled = pack && (pack.bodies[url] || !article.h) && {data:{article, body:pack.bodies[url] || ''}};
  if (bundled && packs.matches(mag, pack)) return bundled;
  if (bundled) {
    if (!offline()) refresh().catch(() => {});
    return bundled;
  }
  return refresh();
}

function cachedCatalog(path) {
  try {
    const data = (record(path) || {}).data;
    return Array.isArray(data) && data.length ? data : null;
  } catch (err) { return null; }
}

module.exports = {
  record,
  cachedCatalog,
  readArticle,
  CACHE_DIR,
  cacheKey,
  readCache,
  writeCache,
  cacheAge,
  clearCache,
  request,
  getJSON,
  isRemoteNewer,
};
