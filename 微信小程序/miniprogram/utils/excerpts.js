const KEY = 'reader_excerpts';
function all() {
  const value = wx.getStorageSync(KEY);
  return Array.isArray(value) ? value.filter(item => item && item.id && item.url && item.text) : [];
}
function write(items) {
  try { wx.setStorageSync(KEY, items); return true; }
  catch (err) { wx.showToast({ title: '本机保存失败，请重试', icon: 'none' }); return false; }
}
function visible(block) {
  if (!block || block.image || /class="md-(?:sub)?heading"|font-size:\.85em|<img\b/.test(block.html)) return '';
  return block.html.replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
}
function locate(item, blocks) {
  const matches = blocks.map((block,i) => visible(block) === item.text ? i : -1).filter(i => i >= 0);
  if (matches.length === 1) return matches[0];
  const contextual = matches.filter(i => visible(blocks[i-1]) === item.before && visible(blocks[i+1]) === item.after);
  return contextual.length === 1 ? contextual[0] : -1;
}
function citation(item) { return [item.a, '《' + item.magName + '》', item.y + ' 年第 ' + item.i + ' 期', item.t].filter(Boolean).join(' · '); }
function open(item) {
  getApp().globalData.pendingExcerpt = item;
  wx.navigateTo({ url: '/pages/article/article?mag=' + item.mag + '&url=' + encodeURIComponent(item.url) + '&excerpt=' + item.id });
}
module.exports = { all, write, visible, locate, citation, open };
