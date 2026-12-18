const store = require('./store.js');

function tags() {
  const names = new Set();
  for (const item of store.getFavorites()) {
    for (const tag of item.tags || []) names.add(tag);
  }
  return Array.from(names);
}

function choose(url, done) {
  const existing = tags();
  const favorite = store.getFavorites().find(item => item.url === url);
  if (!favorite) return;
  const assigned = favorite.tags || [];
  function toggle(value) {
    const tag = (value || '').trim().slice(0, 30);
    if (!tag) return;
    const list = store.getFavorites().map(item => {
      if (item.url !== url) return item;
      const selected = new Set(item.tags || []);
      if (selected.has(tag)) selected.delete(tag);
      else selected.add(tag);
      return {...item, tags:Array.from(selected)};
    });
    if (!store.saveFavorites(list)) wx.showToast({title:'标签保存失败', icon:'none'});
    if (done) done();
  }
  function show(offset) {
    const options = existing.slice(offset, offset + 4);
    const actions = options.map(tag => assigned.includes(tag) ? '✓ ' + tag : tag);
    actions.push('新建标签');
    if (existing.length > 4) actions.push(offset + 4 < existing.length ? '更多标签' : '返回首组');
    wx.showActionSheet({
      itemList:actions,
      success({tapIndex}) {
        if (tapIndex < options.length) return toggle(options[tapIndex]);
        if (tapIndex > options.length) return show(offset + 4 < existing.length ? offset + 4 : 0);
        wx.showModal({
          title:'新建标签', editable:true, placeholderText:'输入标签名称',
          success({confirm, content}) {
            if (confirm && !assigned.includes((content || '').trim())) toggle(content);
          },
        });
      },
    });
  }
  show(0);
}

module.exports = {tags, choose};
