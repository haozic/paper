const clips = require('../../utils/excerpts.js');
const { isDark } = require('../../utils/theme.js');
const store = require('../../utils/store.js');
const { MAGAZINES } = require('../../utils/config.js');

const STORAGE = 'djyj_task_folders';

function citation(item) {
  const mag = MAGAZINES[item.mag || 'qs'];
  return [item.a, mag && mag.fullName, item.y && item.i && (item.y + ' 年第 ' + item.i + ' 期')].filter(Boolean).join(' · ');
}

const swipe = require('../../utils/swipe.js');

Page(Object.assign({}, swipe, {
  data: { folders: [], folder: null, adding: false, choices: [], themeClass: '' },

  onLoad(query) { this.toAdd = query && clips.all().find(x => x.id === query.addClip); },
  enterFolder(folder) {
    if (this.toAdd) {
      const clip = this.toAdd;
      if (!folder.items.some(x => x.key === clip.id)) {
        const entry = Object.assign({}, clip, { key: clip.id, cite: clips.citation(clip), note: '' });
        const updated = Object.assign({}, folder, { items: folder.items.concat(entry) });
        if (!this.save(this.data.folders.map(f => f.id === folder.id ? updated : f), folder.id)) return;
      }
      this.toAdd = null;
      this.setData({ choosingClip: false });
    }
    this.refresh(this.data.folders, folder.id);
  },
  onShow() {
    this.setData({ choosingClip: !!this.toAdd });
    this.setData({ swipeKey: '', dragKey: '' });
    this.setData({ themeClass: isDark(store.getReadingSettings().theme) ? 'theme-dark' : '' });
    try {
      const raw = wx.getStorageSync(STORAGE) || [];
      if (!Array.isArray(raw)) throw new Error('材料夹格式错误');
      const folders = raw.filter((folder) => folder && folder.id).map((folder) =>
        Object.assign({}, folder, { items: Array.isArray(folder.items)
          ? folder.items.filter((item) => item && typeof item.url === 'string' && item.url.trim()).map(item => Object.assign({}, item, { key: item.key || item.url })) : [] }));
      this.recoveryCopy = JSON.stringify(raw) !== JSON.stringify(folders) ? raw : null;
      this.refresh(folders, this.data.folder && this.data.folder.id);
    } catch (e) {
      this.readFailed = true;
      wx.showToast({ title: '材料夹读取失败，请重新进入', icon: 'none' });
    }
  },

  refresh(folders, id) {
    this.readFailed = false;
    this.setData({ swipeKey: '', dragKey: '', folders, folder: folders.find((item) => item.id === id) || null });
  },

  save(folders, id) {
    if (this.readFailed) return false;
    try {
      if (this.recoveryCopy) wx.setStorageSync(STORAGE + '_recovery', this.recoveryCopy);
      wx.setStorageSync(STORAGE, folders);
      this.recoveryCopy = null;
    } catch (e) {
      wx.showToast({ title: '本机保存失败，请重试', icon: 'none' });
      return false;
    }
    this.refresh(folders, id);
    return true;
  },

  updateFolder(changes) {
    const id = this.data.folder.id;
    return this.save(this.data.folders.map((item) => item.id === id ? Object.assign({}, item, changes) : item), id);
  },

  nameFolder(e) {
    const current = this.data.folder;
    wx.showModal({
      title: current ? '重命名材料夹' : '新建材料夹', editable: true,
      content: current ? current.name : '', placeholderText: '例如：周五调研发言',
      success: (res) => {
        if (!res.confirm) return;
        const name = (res.content || '').trim();
        if (!name || this.data.folders.some((f) => f.name === name && (!current || f.id !== current.id))) {
          wx.showToast({ title: name ? '已有同名材料夹' : '请输入任务名称', icon: 'none' });
          return;
        }
        if (current) this.updateFolder({ name });
        else {
          const folder = { id: Date.now().toString(36), name, items: [] };
          if (this.save([folder].concat(this.data.folders), folder.id)) this.enterFolder(folder);
        }
      },
    });
  },

  openFolder(e) {
    if (this.closeBeforeTap()) return;
    this.enterFolder(this.data.folders.find(f => f.id === e.currentTarget.dataset.id));
  },

  showList() {
    this.setData({ swipeKey: '', folder: null, adding: false });
  },

  chooseArticles() {
    const existing = new Set(this.data.folder.items.map((item) => item.key || item.url));
    const choices = store.getFavorites().filter((item) => !existing.has(item.url)).map((item) =>
      Object.assign({}, item, { key: item.url, cite: citation(item), note: '' })).concat(
      clips.all().filter(x => !existing.has(x.id)).map(x => Object.assign({}, x, { key: x.id, cite: clips.citation(x), note: '' })));
    this.setData({ swipeKey: '', choices, adding: true });
  },

  cancelAdd() {
    this.setData({ adding: false, choices: [] });
  },

  addSelected(e) {
    const urls = new Set(e.detail.value.articles || []);
    const items = this.data.choices.filter((item) => urls.has(item.key || item.url));
    if (!items.length) return wx.showToast({ title: '请先选择文章', icon: 'none' });
    if (this.updateFolder({ items: this.data.folder.items.concat(items) })) this.cancelAdd();
  },

  editNote(e) {
    if (this.closeBeforeTap()) return;
    const url = e.currentTarget.dataset.url;
    const article = this.data.folder.items.find((item) => (item.key || item.url) === url);
    wx.showModal({ title: '这篇材料准备用在哪里？', editable: true, content: article.note,
      placeholderText: '例如：用第二段说明调研方法',
      success: (res) => {
        if (res.confirm) this.updateFolder({ items: this.data.folder.items.map((item) =>
          (item.key || item.url) === url ? Object.assign({}, item, { note: (res.content || '').trim() }) : item) });
      },
    });
  },

  openArticle(e) {
    if (this.closeBeforeTap()) return;
    const { mag, url, key } = e.currentTarget.dataset;
    const entry = this.data.folder.items.find(x => x.key === key);
    if (entry && entry.text) return clips.open(entry);
    wx.navigateTo({ url: '/pages/article/article?mag=' + (mag || 'qs') + '&url=' + encodeURIComponent(url) });
  },

  remove(e) {
    const url = e.currentTarget.dataset.url;
    const id = e.currentTarget.dataset.id;
    const folder = id ? this.data.folders.find((f) => f.id === id) : this.data.folder;
    if (!folder) return;
    this.setData({ swipeKey: '' });
    wx.showModal({ title: url ? '移出这篇材料？' : '删除这个材料夹？',
      content: url ? '将移除本夹中的文章和用途备注。' : '将删除本夹和其中的用途备注，原收藏仍会保留。',
      confirmText: url ? '移出' : '删除',
      success: (res) => {
        if (!res.confirm) return;
        if (url) this.updateFolder({ items: folder.items.filter((item) => (item.key || item.url) !== url) });
        else this.save(this.data.folders.filter((item) => item.id !== folder.id), null);
      },
    });
  },

  exportOutline() {
    const folder = this.data.folder;
    const lines = folder.items.map((item, index) => [
      (index + 1) + '. ' + item.t, item.text, item.note, item.cite, item.url,
    ].filter(Boolean).join('\n'));
    wx.setClipboardData({ data: [folder.name].concat(lines).join('\n\n') });
  },
}));
