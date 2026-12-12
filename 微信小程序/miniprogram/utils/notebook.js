// 笔记与可重建的 /cache 隔离。只写非活动副本，校验后再提交指针。
const LEGACY = 'reader_excerpts';
const INDEX = 'reader_notebook_v1';
const EXPORTED = 'reader_export_v1';
const path = slot => wx.env.USER_DATA_PATH + '/notes-' + slot + '.json';
let cached, unreadable = false;
function verified(meta) {
  if (!meta || ![0,1].includes(meta.slot)) throw Error('索引异常');
  const text = wx.getFileSystemManager().readFileSync(path(meta.slot), 'utf8');
  if (digest(text) !== meta.hash) throw Error('文件校验失败');
  const items = JSON.parse(text);
  if (!valid(items) || items.length !== meta.count) throw Error('文件内容异常');
  return items;
}

// UTF-8 文件大小，不依赖小程序中可能没有的 TextEncoder。
function bytes(text) {
  let size = 0;
  for (const ch of text) size += ch.length === 2 ? 4 : ch < '\x80' ? 1 : ch < '\u0800' ? 2 : 3;
  return size;
}
function digest(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}
function valid(items) {
  return Array.isArray(items) && items.every(n => n && n.id && typeof n.url === 'string' &&
    n.url && typeof n.text === 'string' && n.text);
}
function commit(items) {
  if (!valid(items)) throw Error('笔记格式异常');
  const old = wx.getStorageSync(INDEX);
  const slot = old && old.slot === 1 ? 0 : 1;
  const fs = wx.getFileSystemManager();
  const text = JSON.stringify(items);
  const meta = {slot, hash:digest(text), size:bytes(text), count:items.length};
  if (old) meta.previous = {slot:old.slot,hash:old.hash,size:old.size,count:old.count};
  fs.writeFileSync(path(slot), text, 'utf8');
  if (fs.readFileSync(path(slot), 'utf8') !== text) throw Error('笔记写入校验失败');
  wx.setStorageSync(INDEX, meta);
  cached = {meta, items};
  // 首次迁移成功前不动旧数据。旧键清理失败也不会覆盖新副本。
  if (!old) {
    try { wx.removeStorageSync(LEGACY); } catch (_) {}
  }
}
function read() {
  const meta = wx.getStorageSync(INDEX);
  if (!meta) {
    const items = wx.getStorageSync(LEGACY) || [];
    if (!valid(items)) throw Error('旧版笔记异常');
    if (items.length) {
      try { commit(items); } catch (_) { /* 空间不足时仍可导出旧记录 */ }
    }
    return items;
  }
  if (![0,1].includes(meta.slot)) throw Error('索引异常');
  if (cached && cached.meta.hash === meta.hash && cached.meta.slot === meta.slot) return cached.items;
  const items = verified(meta);
  cached = {meta, items};
  return items;
}
function fallback() {
  const previous = (wx.getStorageSync(INDEX) || {}).previous;
  const items = verified(previous);
  wx.setStorageSync(INDEX,previous);
  cached = {meta:previous,items};
  unreadable = false;
  return items;
}
function all() {
  try {
    const list = read();
    unreadable = false;
    return list.slice();
  } catch (_) {
    if (!unreadable) wx.showToast({title:'笔记读取失败，已暂停写入',icon:'none'});
    unreadable = true;
    return [];
  }
}
function write(items) {
  try {
    if (unreadable) throw Error('只读');
    commit(items);
    return true;
  } catch (_) {
    wx.showToast({title:'笔记未保存，请检查存储空间', icon:'none'});
    return false;
  }
}
function status() {
  let meta, last, legacy;
  try {
    meta = wx.getStorageSync(INDEX);
    last = wx.getStorageSync(EXPORTED);
    if (!meta) legacy = wx.getStorageSync(LEGACY);
  } catch (_) { return {remind:true,time:0}; }
  const hasNotes = meta ? meta.count > 0 : !!(legacy || []).length;
  let low = false;
  try {
    const info = wx.getStorageInfoSync();
    low = info.limitSize > 0 && info.currentSize > info.limitSize * .85;
  } catch (_) {}
  if (meta && meta.size >= 24 * 1024 * 1024) low = true;
  const due = last && Date.now() - last.time >= 30 * 86400000;
  return {time:last && last.time, remind:!!(hasNotes && (low || !last || (due && (!meta || last.hash !== meta.hash))))};
}
module.exports = { INDEX, LEGACY, EXPORTED, bytes, digest, status, read, all, write, commit, fallback };
