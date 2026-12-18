const { issueLabel } = require('../../utils/format.js');
const fonts = require('../../utils/reading-fonts.js');
const clips = require('../../utils/excerpts.js');
const store = require('../../utils/store.js');
const { MAGAZINES } = require('../../utils/config.js');
const tabbar = require('../../utils/tabbar.js');

const nav = require('../../utils/nav.js');

const swipe = require('../../utils/swipe.js');

module.exports = () => Object.assign({}, swipe, {
  data: {
    themeClass:require('../../utils/theme.js').initialClass(),
    tagFilter: '', tagOptions: [], favorites: [], tab: 'articles', excerpts: [], filterUrl: '', expanded: '', undo: false,
    managing: false,
    headingTop: 24,
    headingRight: 108,
  },

  onResize() {
    this.setData(nav.metrics());
  },

  onShow() {
    this.setData({ tab: wx.getStorageSync('reader_fav_tab') || 'articles', swipeKey: '', dragKey: '' });
    if (!this.embedded) tabbar.sync(this, 1, false);
    this.refreshList();
    this.syncQuoteFont();
  },

  syncQuoteFont() {
    const id = store.getReadingSettings().fontFace;
    if (this.data.tab !== 'excerpts' || !this.data.noteCount) return;
    const token = this.fontRequest = (this.fontRequest || 0)+1;
    fonts.load(id).then(font => {
      if (this.fontRequest === token) this.setData({fontStyle:fonts.style(font)});
    }).catch(() => { if (this.fontRequest === token) this.setData({fontStyle:''}); });
  },

  chooseTag(e) { this.setData({tagFilter:Number(e.detail.value) === 0 ? '' : this.data.tagOptions[Number(e.detail.value)-1]}); this.refreshList(); },
  editTags(e) { require('../../utils/favorite-tags.js').choose(e.currentTarget.dataset.url,() => this.refreshList()); },
  refreshList() {
    const excerpts = clips.all().map(c => ({...c, note: (c.note || '').trim(), text: c.text || ''}))
      .filter(c => c.note || c.text.trim());
    const counts = new Map();
    excerpts.forEach(x => counts.set(x.url, (counts.get(x.url) || 0) + 1));
    this.excerpts = excerpts.filter(x => !this.data.filterUrl || x.url === this.data.filterUrl);
    const query = (this.data.noteQuery || '').trim().toLowerCase();
    const noteFeed = [];
    for (const clip of this.excerpts) {
      if (query && ![clip.text,clip.note,clip.t,clip.magName,clip.a].filter(Boolean).join(' ').toLowerCase().includes(query)) continue;
      const created = clip.noteAt || clip.ts || 0;
      const date = new Date(created);
      const dateLabel = created && Number.isFinite(date.getTime())
        ? date.getFullYear()+'年'+(date.getMonth()+1)+'月'+date.getDate()+'日' : '';
      const source = [clip.a, clip.magName && '《'+clip.magName+'》', clip.y && clip.i && issueLabel(clip.y,clip.i,clip.mag)].filter(Boolean).join(' · ');
      noteFeed.push({id:clip.id, note:clip.note, text:clip.text, t:clip.t, mag:clip.mag, url:clip.url,
        source, created, dateLabel, canExpand:clip.text.length > 48 || /[\r\n]/.test(clip.text)});
    }
    noteFeed.sort((a,b)=>b.created-a.created);
    this.feed = noteFeed;
    this.setData({noteFeed:noteFeed.slice(0,20),noteCount:excerpts.length});
    const list = store.getFavorites().map((f) => ({
      tags: Array.isArray(f.tags) ? f.tags : [], tagText:(f.tags || []).join(' · '),
      count: counts.get(f.url) || 0, url: f.url,
      t: f.t || '（无标题）',
      a: f.a || '',
      issueLabel:issueLabel(f.y,f.i,f.mag),
      y: f.y || 0,
      i: f.i || 0,
      mag: f.mag || 'qs',
      magName: MAGAZINES[f.mag] ? MAGAZINES[f.mag].name : (f.mag || ''),
    }));
    const tagOptions = require('../../utils/favorite-tags.js').tags();
    const tagFilter = tagOptions.includes(this.data.tagFilter) ? this.data.tagFilter : '';
    const visibleArticles = list.filter(item => {
      if (tagFilter && !item.tags.includes(tagFilter)) return false;
      return !query || [item.t,item.a,item.magName,item.tagText].join(' ').toLowerCase().includes(query);
    });
    this.setData({...nav.metrics(), favorites:list, tagFilter, tagOptions,
      tagPicker:['全部标签', ...tagOptions], tagIndex:tagOptions.indexOf(tagFilter) + 1,
      visibleArticles, managing:false});
  },

  onReachBottom() {
    if (this.data.tab !== 'excerpts' || !this.feed) return;
    const offset = this.data.noteFeed.length;
    const patch = {};
    for (let i=offset; i<Math.min(offset+20,this.feed.length); i++) patch['noteFeed['+i+']'] = this.feed[i];
    if (Object.keys(patch).length) this.setData(patch);
  },
  searchNotes(e) {
    this.setData({noteQuery:e.detail.value});
    this.refreshList();
  },
  closeEditor() { this.setData({editor:null}); },
  submitThought(e) {
    const id=this.data.editor.id;
    if (clips.write(clips.all().map(c => c.id === id ? {...c, note:e.detail.value, kind:'标注', noteAt:c.noteAt || (c.note && c.ts) || Date.now()} : c))) {
      this.closeEditor();
      this.refreshList();
    }
  },

  switchView(e) {
    const { tab, url } = e.currentTarget.dataset;
    wx.setStorageSync('reader_fav_tab', tab);
    this.setData({ filterUrl: url || '', expanded: '', noteQuery:'' });
    this.onShow();
  },
  clipFor(e) { return (this.excerpts || this.data.excerpts).find(x => x.id === e.currentTarget.dataset.id); },
  openClip(e) { const clip=this.clipFor(e); if (clip && !this.closeBeforeTap()) clips.open(clip); },
  expandClip(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ expanded: this.data.expanded === id ? '' : id });
  },
  clipMenu(e) {
    const clip = this.clipFor(e);
    if (!clip) return;
    wx.showActionSheet({ itemList: [clip.note ? '编辑想法' : '写想法', '复制并附出处', clip.note ? '删除划线与想法' : '删除划线'], success: ({tapIndex}) => {
      if (tapIndex === 1) wx.setClipboardData({ data: clip.text + '\n——' + clips.citation(clip) });
      else if (tapIndex === 2) this.removeClip(e);
      else this.setData({editor:{id:clip.id,quote:clip.text,initial:clip.note || ''}});
    } });
  },
  removeClip(e) {
    const clip = this.clipFor(e);
    if (!clip) return;
    if (clips.write(clips.all().filter(x => x.id !== clip.id))) {
      this.offerUndo('excerpt', clip);
      this.onShow();
    }
  },
  offerUndo(type, item) {
    clearTimeout(this.undoTimer);
    this.removed = { type, item };
    this.setData({ undo: true });
    this.undoTimer = setTimeout(() => this.setData({ undo: false }), 4500);
  },
  restore() {
    if (!this.data.undo || !this.removed) return;
    const { type, item } = this.removed;
    const entries = type === 'excerpt' ? clips.all() : store.getFavorites();
    const key = type === 'excerpt' ? 'id' : 'url';
    const restored = entries.filter(x => x[key] !== item[key]).concat(item).sort((a,b) => (b.ts || 0) - (a.ts || 0));
    if (!(type === 'excerpt' ? clips.write(restored) : store.saveFavorites(restored))) return;
    clearTimeout(this.undoTimer);
    this.setData({ undo: false });
    this.onShow();
  },
  onUnload() { this.fontRequest = null; clearTimeout(this.undoTimer); },
  more() {
    const actions = [];
    if (this.data.favorites.length) {
      actions.push([this.data.managing ? '完成管理' : '管理收藏', () => {
        if (this.data.tab !== 'articles') this.switchView({currentTarget:{dataset:{tab:'articles'}}});
        this.toggleManage();
      }], ['复制收藏清单', () => this.exportFavorites()]);
    }
    actions.push(['导出读书笔记', () => require('../../utils/transfer.js').exportNotes()],
      ['备份与恢复', () => wx.navigateTo({url:'/pages/settings/detail?mode=backup'})]);
    wx.showActionSheet({itemList:actions.map(a=>a[0]),success:({tapIndex}) => actions[tapIndex][1]()});
  },

  toggleManage() {
    this.setData({ managing: !this.data.managing, swipeKey: '', dragKey: '' });
  },

  removeFavorite(e) {
    const url = e.currentTarget.dataset.url;
    if (!this.data.managing && this.data.swipeKey !== url) return;
    const removed = store.getFavorites().find(item => item.url === url);
    if (!store.saveFavorites(store.getFavorites().filter((item) => item.url !== url))) {
      return wx.showToast({ title: '未能移除，请重试', icon: 'none' });
    }
    if (removed) this.offerUndo('article', removed);
    const favorites = this.data.favorites.filter((item) => item.url !== url);
    this.setData({ favorites, visibleArticles:(this.data.visibleArticles || []).filter(f => f.url !== url), swipeKey: '', managing: this.data.managing && favorites.length > 0 });
  },

  openArticle(e) {
    if (this.closeBeforeTap()) return;
    const { url, mag } = e.currentTarget.dataset;
    wx.navigateTo({ url: '/pages/article/article?mag=' + mag + '&url=' + encodeURIComponent(url) });
  },

  exportFavorites() {
    const lines = this.data.favorites.map((f) => {
      const issue = !f.y ? '' : f.mag === 'studytimes' ? issueLabel(f.y,f.i,f.mag) : f.y + '年第' + f.i + '期';
      return f.t + '\n' + [f.magName, issue].filter(Boolean).join(' · ') + '\n' + f.url;
    });
    wx.setClipboardData({
      data: lines.join('\n\n'),
      success() {
        wx.showToast({ title: '已复制到剪贴板', icon: 'none' });
      },
    });
  },

  clearFavorites() {
    wx.showModal({
      title: '清空收藏',
      content: '确定要删除全部收藏吗？',
      confirmColor: '#9e2922',
      success: (res) => {
        if (!res.confirm) return;
        if (!store.saveFavorites([])) return wx.showToast({ title: '未能清空，请重试', icon: 'none' });
        this.setData({ favorites: [], visibleArticles: [], managing: false });
        wx.showToast({ title: '已清空', icon: 'none' });
      },
    });
  },
});
