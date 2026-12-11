const clips = require('../../utils/excerpts.js');
const { isDark } = require('../../utils/theme.js');
const store = require('../../utils/store.js');
const { MAGAZINES } = require('../../utils/config.js');
const tabbar = require('../../utils/tabbar.js');

const nav = require('../../utils/nav.js');

const swipe = require('../../utils/swipe.js');

Page(Object.assign({}, swipe, {
  data: {
    themeClass: '',
    favorites: [], tab: 'articles', excerpts: [], filterUrl: '', expanded: '', undo: false,
    managing: false,
    headingTop: 24,
    headingRight: 108,
  },

  onResize() {
    this.setData(nav.metrics());
  },

  onShow() {
    this.setData({ tab: wx.getStorageSync('reader_fav_tab') || 'articles', swipeKey: '', dragKey: '' });
    tabbar.sync(this, 2, false);
    const settings = store.getReadingSettings();
    const excerpts = clips.all();
    const counts = new Map();
    excerpts.forEach(x => counts.set(x.url, (counts.get(x.url) || 0) + 1));
    this.setData({ excerpts: excerpts.filter(x => !this.data.filterUrl || x.url === this.data.filterUrl) });
    const groups = new Map();
    const query = (this.data.noteQuery || "").trim().toLowerCase();
    for (const clip of this.data.excerpts) {
      if (query && ![clip.text,clip.note,clip.t,clip.magName].filter(Boolean).join(" ").toLowerCase().includes(query)) continue;
      if (!groups.has(clip.url)) groups.set(clip.url, {url:clip.url, title:clip.t, source:clip.magName + ' · ' + clip.y + ' 年第 ' + clip.i + ' 期', items:[]});
      groups.get(clip.url).items.push(clip);
    }
    this.setData({groups:Array.from(groups.values()), noteCount:excerpts.length});
    const list = store.getFavorites().map((f) => ({
      count: counts.get(f.url) || 0, url: f.url,
      t: f.t || '（无标题）',
      a: f.a || '',
      y: f.y || 0,
      i: f.i || 0,
      mag: f.mag || 'qs',
      magName: MAGAZINES[f.mag] ? MAGAZINES[f.mag].name : (f.mag || ''),
    }));
    this.setData(Object.assign(nav.metrics(), { themeClass: isDark(settings.theme) ? 'theme-dark' : '', favorites: list, managing: false }));
  },

  searchNotes(e) {
    this.setData({noteQuery:e.detail.value});
    this.onShow();
  },

  switchView(e) {
    const { tab, url } = e.currentTarget.dataset;
    wx.setStorageSync('reader_fav_tab', tab);
    this.setData({ filterUrl: url || '', expanded: '', noteQuery:'' });
    this.onShow();
  },
  clipFor(e) { return this.data.excerpts.find(x => x.id === e.currentTarget.dataset.id); },
  openClip(e) { if (!this.closeBeforeTap()) clips.open(this.clipFor(e)); },
  expandClip(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ expanded: this.data.expanded === id ? '' : id });
  },
  clipMenu(e) {
    const clip = this.clipFor(e);
    wx.showActionSheet({ itemList: [clip.note ? '编辑想法' : '写想法', '复制并附出处', '删除笔记'], success: ({tapIndex}) => {
      if (tapIndex === 1) wx.setClipboardData({ data: clip.text + '\n——' + clips.citation(clip) });
      else if (tapIndex === 2) this.removeClip(e);
      else wx.showModal({title:'写想法', editable:true, content:clip.note || '', placeholderText:'写下你的想法', success:res => {
        if (res.confirm && clips.write(clips.all().map(c => c.id === clip.id ? Object.assign({},c,{note:(res.content || '').trim()}) : c))) this.onShow();
      }});
    } });
  },
  removeClip(e) {
    const clip = this.clipFor(e);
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
  onUnload() { clearTimeout(this.undoTimer); },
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
    this.setData({ favorites, swipeKey: '', managing: this.data.managing && favorites.length > 0 });
  },

  openArticle(e) {
    if (this.closeBeforeTap()) return;
    if (this.data.managing) return;
    const { url, mag } = e.currentTarget.dataset;
    wx.navigateTo({ url: '/pages/article/article?mag=' + mag + '&url=' + encodeURIComponent(url) });
  },

  exportFavorites() {
    const lines = this.data.favorites.map((f) => {
      const issue = f.y ? f.y + '年第' + f.i + '期' : '';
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
        this.setData({ favorites: [], managing: false });
        wx.showToast({ title: '已清空', icon: 'none' });
      },
    });
  },
}));
