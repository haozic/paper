const store = require('./store.js');
const notes = require('./notebook.js');
const {MAGAZINES} = require('./config.js');
const {KEY} = store;
const preferences = {
  theme:KEY.THEME, fontFace:KEY.FONT_FACE, fontSize:KEY.FONT_SIZE, lineHeight:KEY.LINE_HEIGHT,
  indent:KEY.INDENT, paper:KEY.PAPER, width:KEY.WIDTH
};
const LIMIT = 32 * 1024 * 1024;
const journal = () => wx.env.USER_DATA_PATH + '/restore-pending.json';
const fields = [KEY.FAVORITES, KEY.POSITIONS, ...Object.values(preferences), notes.INDEX, notes.LEGACY];
const object = x => x && typeof x === 'object' && !Array.isArray(x);
const isText = s => typeof s === 'string' && s.trim().length > 0;
const link = s => isText(s) && /^https?:\/\/[^\s]+$/.test(s);
const number = n => Number.isFinite(n) && n >= 0;
const optional = (v, check) => v == null || check(v);
const ratio = r => number(r) && r <= 1;
const validMag = mag => !mag || Object.prototype.hasOwnProperty.call(MAGAZINES, mag);
function check(valid) {
  if (!valid) throw Error('数据格式异常或版本不兼容，未执行恢复');
}
function entry(x) {
  return object(x) && link(x.url) && validMag(x.mag) && optional(x.ts,number) && optional(x.tags,v => Array.isArray(v) && v.every(t => typeof t === 'string' && t.length <= 30)) &&
    ['t','a','s','mag','magName'].every(k => optional(x[k],v => typeof v === 'string')) &&
    ['y','i'].every(k => optional(x[k],number));
}
function segment(s) {
  return object(s) && isText(s.text) && optional(s.start,number) && optional(s.paragraph, number) &&
    ['paragraphText','before','after'].every(k => optional(s[k],v => typeof v === 'string'));
}
function validate(data) {
  check(object(data) && Array.isArray(data.notes) && Array.isArray(data.favorites) &&
    object(data.positions) && object(data.settings));
  check(data.favorites.every(entry));
  for (const n of data.notes) {
    check(entry(n) && segment(n) && isText(n.id) && /^[\w.:-]+$/.test(n.id) &&
      optional(n.color,v => ['#70a58b','#c49a39','#6195c8','#c77d98'].includes(v)) && optional(n.note, v => typeof v === 'string') && optional(n.noteAt, number) &&
      optional(n.segments,v => Array.isArray(v) && v.length && v.every(segment)));
  }
  for (const [url,p] of Object.entries(data.positions)) {
    check(link(url) && object(p) && ratio(p.ratio) && optional(p.ts,number) && validMag(p.mag) &&
      optional(p.title,v => typeof v === 'string') &&
      optional(p.anchor,a => object(a) && number(a.id) && ratio(a.fraction)));
  }
  const s = data.settings;
  check(['light','dark','auto'].includes(s.theme) && ['default','serif','kai'].includes(s.fontFace) &&
    ['white','warm','default'].includes(s.paper) && [0,2].includes(s.indent) && [-1,0,1].includes(s.width) &&
    number(s.fontSize) && s.fontSize >= 12 && s.fontSize <= 40 && number(s.lineHeight) && s.lineHeight >= 1 && s.lineHeight <= 4);
  return data;
}
function snapshot() {
  return validate({notes:notes.read(), favorites:wx.getStorageSync(KEY.FAVORITES) || [],
    positions:wx.getStorageSync(KEY.POSITIONS) || {}, settings:store.getReadingSettings()});
}
function summary(data) {
  return { favorites:data.favorites.length, marks:data.notes.length,
    thoughts:data.notes.filter(n => n.note && n.note.trim()).length, positions:Object.keys(data.positions).length };
}
function encode(data) {
  const payload = {format:'zhigeng-reader',version:1,created:Date.now(),data:validate(data)};
  const text = JSON.stringify({...payload,checksum:notes.digest(JSON.stringify(payload))});
  if (notes.bytes(text) > LIMIT) throw Error('备份超过 32 MB，请先导出可读笔记并保留本机数据');
  return text;
}
function decode(text) {
  check(typeof text === 'string' && notes.bytes(text) <= LIMIT);
  let payload;
  try { payload = JSON.parse(text); } catch (_) { throw Error('无法读取此文件，请选择完整的 JSON 备份'); }
  check(object(payload) && payload.format === 'zhigeng-reader' && payload.version === 1 && number(payload.created));
  const checksum = payload.checksum;
  delete payload.checksum;
  if (notes.digest(JSON.stringify(payload)) !== checksum) throw Error('文件校验失败，请重新选择原始备份');
  return validate(payload.data);
}
function merge(local, incoming) {
  const favorites = new Map(local.favorites.map(f => [f.url,f]));
  for (const f of incoming.favorites) if (!favorites.has(f.url)) favorites.set(f.url,f);
  const entries = new Map(local.notes.map(n => [n.id,n]));
  let conflicts = 0;
  for (const n of incoming.notes) {
    const existing = entries.get(n.id);
    if (!existing) entries.set(n.id,n);
    else if (existing.text !== n.text || existing.note !== n.note || existing.url !== n.url) conflicts++;
  }
  const positions = {...incoming.positions,...local.positions};
  // 与日常保存进度一致，优先保留本机记录，再补入最近的缺失项。
  const remaining = Math.max(0,200 - Object.keys(local.positions).length);
  Object.keys(incoming.positions).filter(url => !local.positions[url])
    .sort((a,b) => (positions[b].ts || 0) - (positions[a].ts || 0)).slice(remaining)
    .forEach(url => delete positions[url]);
  const settings = {...local.settings};
  for (const [name,key] of Object.entries(preferences)) {
    if (wx.getStorageSync(key) === '') settings[name] = incoming.settings[name];
  }
  return {conflicts, data:{notes:Array.from(entries.values()), favorites:Array.from(favorites.values()), positions, settings}};
}

// 恢复中断时，下一次启动先按白名单回滚旧键和旧笔记指针。
function recover() {
  const fs = wx.getFileSystemManager();
  if (!fs.readdirSync(wx.env.USER_DATA_PATH).includes('restore-pending.json')) return;
  const before = JSON.parse(fs.readFileSync(journal(),'utf8'));
  check(object(before) && fields.every(key => Object.prototype.hasOwnProperty.call(before,key)));
  // 先释放恢复过程中新增的键，以免空间不足导致旧值无法写回。
  for (const key of fields) if (before[key] === '') wx.removeStorageSync(key);
  for (const key of fields) if (before[key] !== '') wx.setStorageSync(key, before[key]);
  fs.unlinkSync(journal());
}
function restore(incoming) {
  recover();
  const local = snapshot();
  const {data} = merge(local,validate(incoming));
  const before = {};
  for (const key of fields) {
    const value = wx.getStorageSync(key);
    before[key] = value === undefined ? '' : value;
  }
  const fs = wx.getFileSystemManager();
  const pending = JSON.stringify(before);
  const temp = journal() + '.tmp';
  fs.writeFileSync(temp,pending,'utf8');
  check(fs.readFileSync(temp,'utf8') === pending);
  fs.renameSync(temp,journal());
  try {
    wx.setStorageSync(KEY.FAVORITES,data.favorites);
    wx.setStorageSync(KEY.POSITIONS,data.positions);
    for (const [name,key] of Object.entries(preferences)) {
      if (before[key] === '') wx.setStorageSync(key,String(data.settings[name]));
    }
    if (data.notes.length !== local.notes.length) notes.commit(data.notes);
    fs.unlinkSync(journal());
  } catch (_) {
    recover();
    throw Error('恢复失败，已保留原有数据，请检查可用空间');
  }
}
function date(ts, time = false) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = n => String(n).padStart(2,'0');
  return d.getFullYear()+'年'+(d.getMonth()+1)+'月'+d.getDate()+'日'+(time ? ' '+pad(d.getHours())+':'+pad(d.getMinutes()) : '');
}
function render(list, markdown) {
  const groups = new Map();
  for (const n of list) {
    if (!groups.has(n.url)) groups.set(n.url, []);
    groups.get(n.url).push(n);
  }
  const lines = [markdown ? '# 知更助手 · 读书笔记' : '知更助手 · 读书笔记'];
  for (const rows of groups.values()) {
    const first = rows[0];
    const source = [first.magName || (MAGAZINES[first.mag] || {}).name,
      first.y && first.i && (first.mag === 'studytimes' ? require('./format.js').issueLabel(first.y,first.i,first.mag) : first.y+'年第'+first.i+'期'),first.a].filter(Boolean).join(' · ');
    lines.push('',(markdown ? '## ' : '')+(first.t || '未命名文章'),'',source,first.url);
    for (const n of rows) {
      lines.push('',date(n.noteAt || n.ts));
      if (n.note && n.note.trim()) lines.push('',n.note);
      lines.push('',n.text.split('\n').map(s => (markdown ? '> ' : '　')+s).join('\n'));
    }
  }
  return lines.join('\n');
}
module.exports = { snapshot, summary, encode, decode, merge, restore, recover, render, date, LIMIT };
