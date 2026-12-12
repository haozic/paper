/**
 * 本地存储：收藏、阅读设置、阅读进度、缓存元信息。
 *
 * 全部走 wx.setStorageSync，与网站的 localStorage 语义一致，
 * 但键名加了 djyj_ 前缀，避免和别的数据混在一起。
 */

const KEY = {
  FAVORITES: 'djyj_favorites',
  FONT_FACE: 'djyj_reading_fontface',
  FONT_SIZE: 'djyj_reading_fontsize',
  THEME: 'djyj_reading_theme',
  LINE_HEIGHT: 'djyj_reading_lineheight',
  WIDTH: 'djyj_reading_width',
  INDENT: 'djyj_reading_indent',
  PAPER: 'djyj_reading_paper',
  POSITIONS: 'djyj_read_positions',
  ETAGS: 'djyj_etags',
};

/**
 * 读一个字符串键。
 * @param {string} key 键名
 * @param {string} fallback 缺省值
 * @returns {string}
 */
function getStr(key, fallback) {
  try {
    const v = wx.getStorageSync(key);
    return v === '' || v === undefined || v === null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

/**
 * 写一个字符串键。
 * @param {string} key 键名
 * @param {string} value 值
 */
function setStr(key, value) {
  try {
    wx.setStorageSync(key, value);
  } catch (e) {
    // 存储写失败不阻断主流程
  }
}

/**
 * 读一个对象键（数组也走这里）。
 * @param {string} key 键名
 * @param {*} fallback 缺省值
 * @returns {*}
 */
function getObj(key, fallback) {
  try {
    const v = wx.getStorageSync(key);
    if (v === '' || v === undefined || v === null) return fallback;
    return v;
  } catch (e) {
    return fallback;
  }
}

/**
 * 写一个对象键。
 * @param {string} key 键名
 * @param {*} value 值
 */
function setObj(key, value) {
  try {
    wx.setStorageSync(key, value);
    return true;
  } catch (e) {
    return false;
  }
}

/* ===== 收藏 ===== */

/**
 * 读收藏列表。
 * @returns {Array} 收藏条目数组
 */
function getFavorites() {
  const list = getObj(KEY.FAVORITES, []);
  if (!Array.isArray(list)) return [];
  return list.filter((item) => item && typeof item.url === 'string' && item.url.trim());
}

/**
 * 保存收藏列表。
 * @param {Array} list 收藏条目数组
 */
function saveFavorites(list) {
  return setObj(KEY.FAVORITES, list);
}

/**
 * 判断某篇文章是否已收藏。
 * @param {string} url 文章地址
 * @returns {boolean}
 */
function isFavorite(url) {
  if (!url) return false;
  return getFavorites().some((it) => it && it.url === url);
}

/**
 * 切换收藏状态。
 * @param {object} article 文章条目 {url, t, a, s, y, i, mag}
 * @returns {boolean|null} 切换后的收藏状态，写入失败返回 null
 */
function toggleFavorite(article) {
  const list = getFavorites();
  const idx = list.findIndex((it) => it && it.url === article.url);
  let now;
  if (idx >= 0) {
    list.splice(idx, 1);
    now = false;
  } else {
    list.unshift({
      url: article.url,
      t: article.t || '',
      a: article.a || '',
      s: article.s || '',
      y: article.y || 0,
      i: article.i || 0,
      mag: article.mag || '',
      ts: Date.now(),
    });
    now = true;
  }
  return saveFavorites(list) ? now : null;
}

/* ===== 阅读设置 ===== */

/**
 * 读全部阅读设置。
 * @returns {object} {fontSize, theme, lineHeight, width, indent, paper}
 */
function getReadingSettings() {
  return {
    fontFace: getStr(KEY.FONT_FACE, 'default'),
    fontSize: parseInt(getStr(KEY.FONT_SIZE, '18'), 10) || 18,
    theme: getStr(KEY.THEME, 'auto'),
    lineHeight: parseFloat(getStr(KEY.LINE_HEIGHT, '1.8')) || 1.8,
    width: parseInt(getStr(KEY.WIDTH, '0'), 10) || 0,
    indent: parseInt(getStr(KEY.INDENT, '2'), 10) || 0,
    paper: getStr(KEY.PAPER, 'default'),
  };
}

/**
 * 保存阅读设置（只写入有值的项）。
 * @param {object} s 设置对象
 */
function saveReadingSettings(s) {
  if (s.fontFace) setStr(KEY.FONT_FACE, s.fontFace);
  if (s.fontSize) setStr(KEY.FONT_SIZE, String(s.fontSize));
  if (s.theme) setStr(KEY.THEME, s.theme);
  if (s.lineHeight) setStr(KEY.LINE_HEIGHT, String(s.lineHeight));
  if (s.width !== undefined && s.width !== null) setStr(KEY.WIDTH, String(s.width));
  if (s.indent !== undefined && s.indent !== null) setStr(KEY.INDENT, String(s.indent));
  if (s.paper) setStr(KEY.PAPER, s.paper);
}

/* ===== 阅读进度 ===== */

/**
 * 读全部阅读进度。
 * @returns {object} {url: {ratio, ts}}
 */
function getPositions() {
  const p = getObj(KEY.POSITIONS, {});
  return p && typeof p === 'object' ? p : {};
}

/**
 * 保存某篇文章的阅读进度。
 * @param {string} url 文章地址
 * @param {number} ratio 阅读比例 0~1
 */
function saveReadPosition(url, ratio, mag, title, anchor) {
  if (!url) return;
  const all = getPositions();
  all[url] = { ratio: Math.max(0, Math.min(1, ratio || 0)), ts: Date.now(), mag: mag, title: title };
  if (anchor) all[url].anchor = anchor;
  // 只保留最近 200 条，避免无限增长
  const keys = Object.keys(all);
  if (keys.length > 200) {
    keys.sort((a, b) => (all[b].ts || 0) - (all[a].ts || 0));
    keys.slice(200).forEach((k) => delete all[k]);
  }
  setObj(KEY.POSITIONS, all);
}

/**
 * 读某篇文章的阅读进度。
 * @param {string} url 文章地址
 * @returns {object|null} {ratio, ts} 或 null
 */
function getReadPosition(url) {
  const all = getPositions();
  return all[url] || null;
}

/* ===== 缓存元信息（ETag）===== */

/**
 * 读全部记录的 ETag。
 * @returns {object} {path: etag}
 */
function getEtags() {
  const e = getObj(KEY.ETAGS, {});
  return e && typeof e === 'object' ? e : {};
}

/**
 * 记一个路径的 ETag。
 * @param {string} path 数据路径
 * @param {string} etag ETag 头
 */
function saveEtag(path, etag) {
  if (!path || !etag) return;
  const all = getEtags();
  all[path] = etag;
  setObj(KEY.ETAGS, all);
}

module.exports = {
  KEY,
  getStr,
  setStr,
  getObj,
  setObj,
  getFavorites,
  saveFavorites,
  isFavorite,
  toggleFavorite,
  getReadingSettings,
  saveReadingSettings,
  getPositions,
  saveReadPosition,
  getReadPosition,
  getEtags,
  saveEtag,
};
